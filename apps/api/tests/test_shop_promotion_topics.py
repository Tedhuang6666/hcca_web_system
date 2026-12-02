"""優惠分類範圍、各分類門檻與分類內指定價格的 PostgreSQL 回歸。"""

from __future__ import annotations

import asyncio
import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession, async_sessionmaker

from api.models.receivable import Receivable
from api.models.shop import Product, ProductCategory, ProductSeries, ProductStatus, ShopPromotion
from api.models.user import User
from api.schemas.shop import (
    ClassOrderUpsert,
    OrderItemCreate,
    ShopPromotionCreate,
    ShopPromotionUpdate,
)
from api.services import shop as shop_svc
from api.services.shop._orders import _sync_order_promotions
from api.services.shop._promotions import (
    PromotionAllocation,
    resolve_promotion,
    resolve_promotions,
)


@pytest.fixture
async def topic_shop(db_session, make_user):
    manager = await make_user()
    buyer = await make_user(student_id="410001")
    categories = [
        ProductCategory(name=name, created_by=manager.id)
        for index, name in enumerate(["衣服", "紀念品", "其他商品"])
    ]
    db_session.add_all(categories)
    await db_session.flush()
    series = ProductSeries(name="系列", category_id=categories[1].id)
    db_session.add(series)
    await db_session.flush()
    products = [
        Product(
            name=category.name,
            price=300,
            stock_quantity=100,
            category_id=category.id if index != 1 else None,
            series_id=series.id if index == 1 else None,
            status=ProductStatus.ACTIVE,
            created_by=manager.id,
        )
        for index, category in enumerate(categories)
    ]
    db_session.add_all(products)
    await db_session.flush()
    return manager, buyer, categories, products


async def _promotion(session, setup, **values):
    manager, _, _, _ = setup
    return await shop_svc.create_promotion(
        session,
        created_by=manager.id,
        data=ShopPromotionCreate(
            name="主題優惠",
            target_category_ids=[],
            discount_type="fixed",
            discount_value=50,
            **values,
        ),
    )


async def _order(session, buyer, product, quantity=1):
    return (
        await shop_svc.create_direct_order(
            session,
            user_id=buyer.id,
            class_id=None,
            data=ClassOrderUpsert(
                user_id=buyer.id, items=[OrderItemCreate(product_id=product.id, quantity=quantity)]
            ),
        )
    )[0]


async def test_minimum_spend_never_combines_topics_across_categories(db_session, topic_shop):
    _, buyer, _, products = topic_shop
    await _promotion(db_session, topic_shop, code="TOPIC500", min_order_price=500)
    preview = await shop_svc.preview_promotion(
        db_session,
        user_id=buyer.id,
        subtotal=600,
        code="TOPIC500",
        product_subtotals={products[0].id: 300, products[1].id: 300},
        product_quantities={products[0].id: 1, products[1].id: 1},
    )
    assert not preview.eligible
    assert preview.reason_code == "minimum_not_met"
    assert preview.shortfall == 200
    with pytest.raises(ValueError, match="各商品分類分開計算"):
        await shop_svc.resolve_promotion(
            db_session,
            user_id=buyer.id,
            subtotal=600,
            code="TOPIC500",
            product_subtotals={products[0].id: 300, products[1].id: 300},
            product_quantities={products[0].id: 1, products[1].id: 1},
        )


@pytest.mark.parametrize("quantities,expected", [((2, 1), 50), ((2, 2), 100)])
async def test_each_qualifying_topic_gets_its_own_discount(
    db_session, topic_shop, quantities, expected
):
    _, buyer, _, products = topic_shop
    await _promotion(db_session, topic_shop, code="PER_TOPIC", min_order_price=500)
    amounts = {
        product.id: count * product.price
        for product, count in zip(products, quantities, strict=False)
    }
    result = await shop_svc.resolve_promotion(
        db_session,
        user_id=buyer.id,
        subtotal=sum(amounts.values()),
        code="PER_TOPIC",
        product_subtotals=amounts,
        product_quantities={
            product.id: count for product, count in zip(products, quantities, strict=False)
        },
    )
    assert result.discount_amount == expected


async def test_minimum_quantity_also_stays_within_each_topic(db_session, topic_shop):
    _, buyer, _, products = topic_shop
    await _promotion(db_session, topic_shop, min_quantity=2)
    preview = await shop_svc.preview_promotion(
        db_session,
        user_id=buyer.id,
        subtotal=600,
        product_subtotals={row.id: 300 for row in products[:2]},
        product_quantities={row.id: 1 for row in products[:2]},
    )
    assert not preview.eligible
    assert preview.reason_code == "quantity_not_met"
    assert preview.quantity_shortfall == 1


async def test_coupon_preview_matches_stacked_topic_automatic_discount(db_session, topic_shop):
    manager, buyer, categories, products = topic_shop
    await _promotion(db_session, topic_shop)
    await shop_svc.create_promotion(
        db_session,
        created_by=manager.id,
        data=ShopPromotionCreate(
            name="服飾優惠碼",
            code="CLOTHES25",
            target_category_ids=[categories[0].id],
            discount_type="fixed",
            discount_value=25,
        ),
    )
    context = {
        "user_id": buyer.id,
        "subtotal": 600,
        "code": "CLOTHES25",
        "product_subtotals": {row.id: 300 for row in products[:2]},
        "product_quantities": {row.id: 1 for row in products[:2]},
    }
    preview = await shop_svc.preview_promotion(db_session, **context)
    result = await resolve_promotions(db_session, **context)
    assert preview.eligible
    assert preview.discount_amount == result.discount_amount == 125
    assert len(preview.allocations) == len(result.allocations) == 2


async def test_bundle_rejects_products_from_multiple_categories(db_session, topic_shop):
    manager, buyer, categories, products = topic_shop
    with pytest.raises(ValueError, match="同一商品分類"):
        await shop_svc.create_promotion(
            db_session,
            created_by=manager.id,
            data=ShopPromotionCreate(
                name="跨分類套組",
                target_category_ids=[row.id for row in categories[:2]],
                target_product_ids=[row.id for row in products[:2]],
                discount_type="bundle_price",
                discount_value=450,
            ),
        )


async def test_selected_topics_exclude_other_topics_and_include_future_products(
    db_session, topic_shop
):
    manager, buyer, categories, products = topic_shop
    promotion = await shop_svc.create_promotion(
        db_session,
        created_by=manager.id,
        data=ShopPromotionCreate(
            name="衣服優惠",
            target_category_ids=[categories[0].id],
            discount_type="percentage",
            discount_value=10,
        ),
    )
    later = Product(
        name="新商品",
        price=200,
        stock_quantity=100,
        category_id=categories[0].id,
        status=ProductStatus.ACTIVE,
        created_by=manager.id,
    )
    db_session.add(later)
    await db_session.flush()
    result = await shop_svc.resolve_promotion(
        db_session,
        user_id=buyer.id,
        subtotal=800,
        product_subtotals={products[0].id: 300, products[1].id: 300, later.id: 200},
        product_quantities={products[0].id: 1, products[1].id: 1, later.id: 1},
    )
    assert result.promotion.id == promotion.id
    assert result.discount_amount == 50


async def test_override_prices_work_across_topics_and_order_scopes(db_session, topic_shop):
    manager, buyer, categories, products = topic_shop
    promotion = await shop_svc.create_promotion(
        db_session,
        created_by=manager.id,
        data=ShopPromotionCreate(
            name="幹部價",
            target_category_ids=[row.id for row in categories],
            target_identifiers=[buyer.student_id],
            target_product_ids=[row.id for row in products],
            discount_type="price_override",
            discount_value=0,
            product_price_overrides=[
                {"product_id": row.id, "unit_price": 100 + index * 10}
                for index, row in enumerate(products)
            ],
        ),
    )
    for index, product in enumerate(products):
        order = await _order(db_session, buyer, product)
        assert order.promotion_id == promotion.id
        assert next(item for item in order.items if item.product_id == product.id).unit_price == 300
        expected = 200 - index * 10
        assert order.discount_amount == expected
    serialized = shop_svc.serialize_promotion(promotion)
    assert set(serialized.target_category_ids) == {row.id for row in categories}


async def test_topic_update_reprices_unpaid_orders_in_every_category(db_session, topic_shop):
    _, buyer, categories, products = topic_shop
    orders = [await _order(db_session, buyer, products[index]) for index in [0, 2]]
    promotion = await _promotion(db_session, topic_shop)
    assert [order.discount_amount for order in orders] == [50, 50]
    await shop_svc.update_promotion(
        db_session, promotion, data=ShopPromotionUpdate(target_category_ids=[categories[0].id])
    )
    assert [order.discount_amount for order in orders] == [50, 0]
    receivables = list(
        await db_session.scalars(
            select(Receivable).where(Receivable.source_id.in_([row.id for row in orders]))
        )
    )
    assert sorted(row.amount for row in receivables) == [250, 300]
    await shop_svc.update_promotion(
        db_session, promotion, data=ShopPromotionUpdate(name="只改名稱")
    )
    assert promotion.target_category_ids == [str(categories[0].id)]
    await shop_svc.update_promotion(
        db_session, promotion, data=ShopPromotionUpdate(target_category_ids=[])
    )
    assert [order.discount_amount for order in orders] == [50, 50]


async def test_topic_scope_api_validates_ids_and_keeps_manager_permission(
    db_session, topic_shop, admin_user, member_user, client, authed_client_factory
):
    _, _, categories, products = topic_shop
    payload = {
        "name": "主題優惠",
        "target_category_ids": [str(categories[0].id)],
        "discount_type": "fixed",
        "discount_value": 50,
    }
    assert (await client.post("/shop/promotions", json=payload)).status_code == 401
    assert (
        await authed_client_factory(member_user).post("/shop/promotions", json=payload)
    ).status_code == 403
    manager = authed_client_factory(admin_user)
    response = await manager.post("/shop/promotions", json=payload)
    assert response.status_code == 201
    assert response.json()["target_category_ids"] == payload["target_category_ids"]
    missing = await manager.post(
        "/shop/promotions", json={**payload, "target_category_ids": [str(uuid.uuid4())]}
    )
    assert missing.status_code == 422
    mismatch = await manager.post(
        "/shop/promotions", json={**payload, "target_product_ids": [str(products[1].id)]}
    )
    assert mismatch.status_code == 422


@pytest.mark.parametrize("with_coupon", [False, True])
async def test_all_automatic_promotions_stack_and_match_preview(
    db_session, topic_shop, with_coupon
):
    manager, buyer, categories, products = topic_shop
    promotions = []
    for index, amount in enumerate([40, 60, 80]):
        promotions.append(
            await shop_svc.create_promotion(
                db_session,
                created_by=manager.id,
                data=ShopPromotionCreate(
                    name=f"優惠{index + 1}",
                    target_category_ids=[row.id for row in categories[:2]],
                    target_product_ids=[products[index % 2].id],
                    discount_type="fixed",
                    discount_value=amount,
                ),
            )
        )
    if with_coupon:
        await _promotion(db_session, topic_shop, code="STACK50")
    context = {
        "user_id": buyer.id,
        "subtotal": 600,
        "code": "STACK50" if with_coupon else None,
        "product_subtotals": {row.id: 300 for row in products[:2]},
        "product_quantities": {row.id: 1 for row in products[:2]},
    }
    preview = await shop_svc.preview_promotion(db_session, **context)
    result = await resolve_promotions(db_session, **context)
    assert preview.discount_amount == result.discount_amount == (280 if with_coupon else 180)
    expected = {row.id: amount for row, amount in zip(promotions, [40, 60, 80], strict=True)}
    assert {
        row.promotion.id: row.discount_amount
        for row in result.allocations
        if row.promotion.code is None
    } == expected
    assert preview.allocations == result.allocations
    assert all(row.name in preview.reason for row in promotions)


@pytest.mark.parametrize("with_coupon", [False, True])
async def test_stacked_discounts_never_exceed_subtotal(db_session, topic_shop, with_coupon):
    manager, buyer, categories, products = topic_shop
    for index in range(3):
        await shop_svc.create_promotion(
            db_session,
            created_by=manager.id,
            data=ShopPromotionCreate(
                name=f"折抵{index}",
                target_category_ids=[categories[0].id],
                discount_type="fixed",
                discount_value=200,
            ),
        )
    if with_coupon:
        await _promotion(db_session, topic_shop, code="CAP50")
    context = {
        "user_id": buyer.id,
        "subtotal": 300,
        "code": "CAP50" if with_coupon else None,
        "product_subtotals": {products[0].id: 300},
        "product_quantities": {products[0].id: 1},
    }
    preview = await shop_svc.preview_promotion(db_session, **context)
    result = await resolve_promotions(db_session, **context)
    assert preview.discount_amount == result.discount_amount == 300
    assert preview.allocations == result.allocations
    assert len(result.allocations) == (3 if with_coupon else 2)
    assert all(row.discount_amount > 0 for row in result.allocations)


async def test_multiple_automatic_promotions_reprice_orders_and_receivables(db_session, topic_shop):
    manager, buyer, categories, products = topic_shop
    order = await _order(db_session, buyer, products[0])
    promotions = []
    for index, amount in enumerate([50, 80, 100]):
        promotions.append(
            await shop_svc.create_promotion(
                db_session,
                created_by=manager.id,
                data=ShopPromotionCreate(
                    name=f"追加優惠{index}",
                    target_category_ids=[categories[0].id],
                    discount_type="fixed",
                    discount_value=amount,
                    max_uses=1,
                ),
            )
        )
    assert (order.discount_amount, order.total_price) == (230, 70)
    assert len(order.applied_promotions) == 3
    receivable = await db_session.scalar(select(Receivable).where(Receivable.source_id == order.id))
    assert receivable.amount == 70
    preview = await shop_svc.preview_registration_promotion(
        db_session, user_id=buyer.id, code=None, category_id=categories[0].id
    )
    assert len(preview.output.applied_promotions) == 3
    assert preview.output.discount_amount == 230
    await shop_svc.apply_registration_promotion(
        db_session, buyer, code=None, category_id=categories[0].id
    )
    assert [row.used_count for row in promotions] == [1, 1, 1]
    assert order.total_price == 70
    await shop_svc.update_promotion(
        db_session, promotions[1], data=ShopPromotionUpdate(is_active=False)
    )
    assert (order.discount_amount, order.total_price, receivable.amount) == (150, 150, 150)
    assert [row.used_count for row in promotions] == [1, 0, 1]
    assert {row.promotion_id for row in order.applied_promotions} == {
        promotions[0].id,
        promotions[2].id,
    }


async def test_each_target_product_has_one_shared_gift_limit_across_quantities(
    db_session, topic_shop
):
    manager, buyer, categories, products = topic_shop
    promotion = await shop_svc.create_promotion(
        db_session,
        created_by=manager.id,
        data=ShopPromotionCreate(
            name="兩項贈品各送兩件",
            target_category_ids=[row.id for row in categories[:2]],
            target_product_ids=[row.id for row in products[:2]],
            discount_type="percentage",
            discount_value=100,
            gift_quantity=2,
            min_order_price=500,
        ),
    )
    context = {
        "user_id": buyer.id,
        "subtotal": 1500,
        "product_subtotals": {products[0].id: 900, products[1].id: 600},
        "product_quantities": {products[0].id: 3, products[1].id: 2},
    }
    preview = await shop_svc.preview_promotion(db_session, **context)
    result = await resolve_promotions(db_session, **context)
    assert preview.discount_amount == result.discount_amount == 1200
    assert result.allocations[0].promotion.id == promotion.id
    context["subtotal"] = 1200
    context["product_subtotals"][products[1].id] = 300
    context["product_quantities"][products[1].id] = 1
    result = await resolve_promotions(db_session, **context)
    assert result.discount_amount == 600  # 未達門檻的另一主題不贈送。


@pytest.mark.parametrize("topic_scope", [False, True])
@pytest.mark.parametrize("with_coupon", [False, True])
async def test_bundle_pricing_matches_preview_orders_and_receivables(
    db_session, topic_shop, topic_scope, with_coupon
):
    manager, buyer, categories, products = topic_shop
    badge = products[0]
    charm = Product(
        name="新吊飾",
        price=50,
        stock_quantity=100,
        category_id=categories[0].id,
        status=ProductStatus.ACTIVE,
        created_by=manager.id,
    )
    badge.price, charm.price = 30, 50
    db_session.add(charm)
    await db_session.flush()
    scope = (
        {"target_category_ids": [categories[0].id]} if topic_scope else {"target_category_ids": []}
    )
    public_bundle = await shop_svc.create_promotion(
        db_session,
        created_by=manager.id,
        data=ShopPromotionCreate(
            name="紀念徽章&吊飾套組優惠",
            code="NEREID75" if with_coupon else None,
            target_product_ids=[badge.id, charm.id],
            discount_type="bundle_price",
            discount_value=75,
            **scope,
        ),
    )
    staff_price = await shop_svc.create_promotion(
        db_session,
        created_by=manager.id,
        data=ShopPromotionCreate(
            name="班聯會幹部優惠",
            target_identifiers=[buyer.student_id],
            target_product_ids=[badge.id, charm.id],
            discount_type="price_override",
            discount_value=0,
            product_price_overrides=[
                {"product_id": badge.id, "unit_price": 25},
                {"product_id": charm.id, "unit_price": 45},
            ],
            **scope,
        ),
    )
    order = (
        await shop_svc.create_direct_order(
            db_session,
            user_id=buyer.id,
            class_id=None,
            data=ClassOrderUpsert(
                user_id=buyer.id,
                items=[OrderItemCreate(product_id=row.id, quantity=1) for row in [badge, charm]],
            ),
        )
    )[0]
    if with_coupon:
        order = await shop_svc.apply_registration_promotion(
            db_session, buyer, code="NEREID75", category_id=None
        )
    assert order.total_price == 70
    staff_bundle = await shop_svc.create_promotion(
        db_session,
        created_by=manager.id,
        data=ShopPromotionCreate(
            name="班聯會幹部套組優惠",
            target_identifiers=[buyer.student_id],
            target_product_ids=[badge.id, charm.id],
            discount_type="bundle_price",
            discount_value=65,
            max_uses=1,
            **scope,
        ),
    )
    context = {
        "user_id": buyer.id,
        "subtotal": 80,
        "code": "NEREID75" if with_coupon else None,
        "product_subtotals": {badge.id: 30, charm.id: 50},
        "product_quantities": {badge.id: 1, charm.id: 1},
        "current_promotion_ids": {staff_bundle.id},
    }
    preview = await shop_svc.preview_promotion(db_session, **context)
    resolved = await resolve_promotions(db_session, **context)
    assert preview.allocations == resolved.allocations
    assert preview.discount_amount == order.discount_amount == 15
    assert order.total_price == 65
    assert {row.promotion_id for row in order.applied_promotions} == {staff_bundle.id}
    assert [row.used_count for row in [public_bundle, staff_price, staff_bundle]] == [0, 0, 1]
    receivable = await db_session.scalar(select(Receivable).where(Receivable.source_id == order.id))
    assert receivable.amount == 65
    await shop_svc.apply_registration_promotion(db_session, buyer, code=None, category_id=None)
    assert (order.total_price, receivable.amount, staff_bundle.used_count) == (65, 65, 1)

    # 幹部套組停用後，改採更划算的幹部單品價，並釋放未採用套組的名額。
    await shop_svc.update_promotion(
        db_session, staff_bundle, data=ShopPromotionUpdate(is_active=False)
    )
    if with_coupon:
        await shop_svc.apply_registration_promotion(
            db_session, buyer, code="NEREID75", category_id=None
        )
    assert (order.total_price, receivable.amount) == (70, 70)
    assert [row.used_count for row in [public_bundle, staff_price, staff_bundle]] == [0, 1, 0]


async def test_author_discount_and_bundles_choose_lower_price_across_order_lifecycle(
    db_session, topic_shop
):
    manager, buyer, categories, products = topic_shop
    shirt, jacket = products[:2]
    shirt.price, jacket.price = 300, 750
    jacket.category_id = categories[0].id
    await db_session.flush()
    scope = {"target_category_ids": [categories[0].id]}
    bundle = await shop_svc.create_promotion(
        db_session,
        created_by=manager.id,
        data=ShopPromotionCreate(
            name="外套棉T套餐",
            target_product_ids=[shirt.id, jacket.id],
            discount_type="bundle_price",
            discount_value=1000,
            max_uses=1,
            **scope,
        ),
    )
    order = (
        await shop_svc.create_direct_order(
            db_session,
            user_id=buyer.id,
            class_id=None,
            data=ClassOrderUpsert(
                user_id=buyer.id,
                items=[
                    OrderItemCreate(product_id=shirt.id, quantity=2),
                    OrderItemCreate(product_id=jacket.id, quantity=4),
                ],
            ),
        )
    )[0]
    assert (order.total_price, bundle.used_count) == (3500, 1)
    author = await shop_svc.create_promotion(
        db_session,
        created_by=manager.id,
        data=ShopPromotionCreate(
            name="作者九折",
            target_identifiers=[buyer.student_id],
            discount_type="percentage",
            discount_value=10,
            **scope,
        ),
    )
    receivable = await db_session.scalar(select(Receivable).where(Receivable.source_id == order.id))
    assert (order.total_price, receivable.amount) == (3240, 3240)
    assert (bundle.used_count, author.used_count) == (0, 1)

    gift = await shop_svc.create_promotion(
        db_session,
        created_by=manager.id,
        data=ShopPromotionCreate(
            name="作者外套贈品",
            target_identifiers=[buyer.student_id],
            target_product_ids=[jacket.id],
            discount_type="percentage",
            discount_value=100,
            **scope,
        ),
    )
    context = {
        "user_id": buyer.id,
        "subtotal": 3600,
        "product_subtotals": {shirt.id: 600, jacket.id: 3000},
        "product_quantities": {shirt.id: 2, jacket.id: 4},
        "current_promotion_ids": {author.id, gift.id},
    }
    preview = await shop_svc.preview_promotion(db_session, **context)
    resolved = await resolve_promotions(db_session, **context)
    assert preview.allocations == resolved.allocations
    assert preview.discount_amount == order.discount_amount == 1035
    assert (order.total_price, receivable.amount) == (2565, 2565)
    assert {row.promotion_id for row in order.applied_promotions} == {author.id, gift.id}

    # 套餐調得更划算後，兩套採套餐價，剩餘的一件外套繼續享作者九折。
    await shop_svc.update_promotion(
        db_session, bundle, data=ShopPromotionUpdate(discount_value=900)
    )
    assert (order.total_price, receivable.amount) == (2475, 2475)
    assert (bundle.used_count, author.used_count, gift.used_count) == (1, 1, 1)
    assert {row.promotion_id: row.discount_amount for row in order.applied_promotions} == {
        bundle.id: 300,
        author.id: 75,
        gift.id: 750,
    }


async def test_manual_recalculation_repairs_stale_totals_and_skips_paid_orders(
    db_session, topic_shop
):
    from api.services.shop._promotion_orders import recalculate_orders

    manager, buyer, categories, products = topic_shop
    shirt, jacket = products[:2]
    shirt.price, jacket.price = 300, 750
    jacket.category_id = categories[0].id
    await db_session.flush()
    await shop_svc.create_promotion(
        db_session,
        created_by=manager.id,
        data=ShopPromotionCreate(
            name="外套棉T套餐",
            target_product_ids=[shirt.id, jacket.id],
            discount_type="bundle_price",
            discount_value=1000,
            target_category_ids=[categories[0].id],
        ),
    )
    order = (
        await shop_svc.create_direct_order(
            db_session,
            user_id=buyer.id,
            class_id=None,
            data=ClassOrderUpsert(
                user_id=buyer.id,
                items=[
                    OrderItemCreate(product_id=shirt.id, quantity=1),
                    OrderItemCreate(product_id=jacket.id, quantity=1),
                ],
            ),
        )
    )[0]
    assert (order.discount_amount, order.total_price) == (50, 1000)

    order.discount_amount, order.total_price = 0, order.subtotal_price
    await db_session.flush()
    [fixed] = await recalculate_orders(db_session, [order.id])
    assert (fixed.status, fixed.old_total, fixed.new_total) == ("updated", 1050, 1000)

    [again] = await recalculate_orders(db_session, [order.id])
    assert again.status == "unchanged"

    order.is_paid = True
    await db_session.flush()
    [paid] = await recalculate_orders(db_session, [order.id])
    assert paid.status == "skipped"
    missing = await recalculate_orders(db_session, [uuid.uuid4()])
    assert [row.status for row in missing] == ["skipped"]


async def test_single_use_promotion_is_reserved_once_across_concurrent_orders(
    db_session: AsyncSession,
) -> None:
    bind = db_session.bind
    assert isinstance(bind, AsyncConnection)
    if bind.dialect.name != "postgresql":
        pytest.skip("需要 PostgreSQL row locks")

    factory = async_sessionmaker(bind.engine, expire_on_commit=False)
    actor_id = uuid.uuid4()
    category_id = uuid.uuid4()
    product_id = uuid.uuid4()
    async with factory() as setup:
        actor = User(
            id=actor_id,
            email=f"promotion-race-{uuid.uuid4().hex[:12]}@school.edu",
            display_name="優惠測試管理者",
            is_active=True,
            is_verified=True,
        )
        setup.add(actor)
        await setup.flush()
        category = ProductCategory(
            id=category_id,
            name="限用優惠分類",
            created_by=actor.id,
        )
        product = Product(
            id=product_id,
            name="限用優惠商品",
            price=100,
            stock_quantity=10,
            category_id=category.id,
            status=ProductStatus.ACTIVE,
            created_by=actor.id,
        )
        setup.add_all([category, product])
        await setup.flush()
        promotion = await shop_svc.create_promotion(
            setup,
            data=ShopPromotionCreate(
                name="限用一次",
                code="RACEONCE",
                target_category_ids=[category.id],
                discount_type="fixed",
                discount_value=10,
                max_uses=1,
            ),
            created_by=actor.id,
        )
        promotion_id = promotion.id
        await setup.commit()

    rejected_reasons: list[str] = []

    async def attempt_order() -> bool:
        async with factory() as session:
            try:
                result = await resolve_promotion(
                    session,
                    user_id=actor_id,
                    subtotal=100,
                    code="RACEONCE",
                    product_subtotals={product_id: 100},
                    product_quantities={product_id: 1},
                )
            except ValueError as exc:
                rejected_reasons.append(str(exc))
                await session.rollback()
                return False
            assert result.promotion is not None
            await _sync_order_promotions(
                session,
                SimpleNamespace(
                    applied_promotions=[],
                    promotion_id=None,
                    promotion_code=None,
                    items=[],
                ),
                (PromotionAllocation(result.promotion, result.discount_amount),),
            )
            await session.commit()
            return True

    try:
        accepted = await asyncio.wait_for(
            asyncio.gather(attempt_order(), attempt_order()), timeout=5
        )
        assert sorted(accepted) == [False, True], rejected_reasons
        async with factory() as verify:
            promotion = await verify.get(ShopPromotion, promotion_id)
            assert promotion is not None
            assert promotion.used_count == 1
    finally:
        async with factory() as cleanup:
            await cleanup.execute(delete(ShopPromotion).where(ShopPromotion.id == promotion_id))
            await cleanup.execute(delete(Product).where(Product.id == product_id))
            await cleanup.execute(delete(ProductCategory).where(ProductCategory.id == category_id))
            await cleanup.execute(delete(User).where(User.id == actor_id))
            await cleanup.commit()
