"""活動流程範本：依實際辦理經驗排出的里程碑與步驟，日期以「關鍵日」往前後推算。"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta

from api.models.project import ProjectType
from api.services.project_time import TAIPEI


@dataclass(frozen=True)
class Flow:
    label: str
    hint: str
    project_type: ProjectType
    anchor_label: str
    # (名稱, 相對關鍵日的天數, 持續天數)
    milestones: tuple[tuple[str, int, int], ...]
    # (名稱, 前端捷徑 action)
    steps: tuple[tuple[str, str | None], ...]


_SALE_STEPS: tuple[tuple[str, str | None], ...] = (
    ("連結商品分類", "link_category"),
    ("發布預購公告", "announcement"),
    ("催繳款項", "payment_reminder"),
    ("確認班級收款", "class_payments"),
    ("連結活動預算", "budget_node"),
    ("發放與結算", None),
    ("收入入帳", None),
)

# 前五個鍵與 ProjectType 相同，是各類型的預設流程。
FLOWS: dict[str, Flow] = {
    ProjectType.SALE: Flow(
        "商品販售",
        "預購、催繳、班級收款、發放",
        ProjectType.SALE,
        "發放日",
        (("開放預購", -28, 14), ("繳費截止", -10, 1), ("發放取貨", 0, 1)),
        _SALE_STEPS,
    ),
    ProjectType.REGISTRATION: Flow(
        "活動報名",
        "報名問卷、繳費通知、活動提醒",
        ProjectType.REGISTRATION,
        "活動當天",
        (("報名期間", -21, 14), ("繳費截止", -5, 1), ("活動當天", 0, 1)),
        (
            ("建立報名問卷", "survey"),
            ("發布活動公告", "announcement"),
            ("人工審核報名名單", None),
            ("寄報名成功與繳費通知", "survey_email"),
            ("活動前提醒", "calendar_email"),
            ("連結活動預算", "budget_node"),
            ("活動成果紀錄", None),
        ),
    ),
    ProjectType.RECRUITMENT: Flow(
        "幹部招募",
        "幹介、報名、分部面試、錄取、儲幹課",
        ProjectType.RECRUITMENT,
        "錄取公布",
        (
            ("幹部介紹收集", -77, 1),
            ("幹部介紹發布", -38, 1),
            ("報名截止", -14, 1),
            ("面試期間", -11, 7),
            ("錄取公布", 0, 1),
            ("第一次儲幹會議", 7, 1),
            ("儲幹培訓課", 93, 1),
        ),
        (
            ("建立報名問卷", "survey"),
            ("發布招募公告", "announcement"),
            ("寄書審說明信", "survey_email"),
            ("寄面試通知", "survey_email"),
            ("指派職位並寄錄取通知", "survey_positions"),
            ("第一次召集通知", "calendar_email"),
            ("連結迎新預算", "budget_node"),
        ),
    ),
    ProjectType.MEETING: Flow(
        "會議",
        "開會通知、行事曆、會議紀錄",
        ProjectType.MEETING,
        "開會日",
        (("開會時間", 0, 1),),
        (
            ("發開會通知公文", "meeting_notice"),
            ("寄會議通知", "document_email"),
            ("同步到行事曆", "calendar_sync"),
            ("會議紀錄", "meeting_record"),
        ),
    ),
    ProjectType.GENERAL: Flow(
        "一般事務", "自訂步驟與期限", ProjectType.GENERAL, "期限", (("期限", 0, 1),), ()
    ),
    "merch": Flow(
        "預購商品（如校商）",
        "徵稿投票、模特兒、DM、預購、收款、到貨發放",
        ProjectType.SALE,
        "發放日",
        (
            ("品項定案會議", -138, 1),
            ("設計徵稿開始", -135, 1),
            ("投票結果公布", -64, 1),
            ("模特兒徵選", -62, 4),
            ("定價", -60, 1),
            ("DM 拍攝", -49, 1),
            ("宣傳貼文發布", -40, 1),
            ("預購期間", -28, 14),
            ("收款", -16, 2),
            ("到貨清點", -1, 1),
            ("發放", 0, 1),
        ),
        (
            ("建立徵稿或投票問卷", "survey"),
            ("寄投稿中選通知", "merchandise_winners_email"),
            ("寄模特兒試鏡通知", "merchandise_tryout_email"),
            *_SALE_STEPS,
        ),
    ),
    "delivery": Flow(
        "代送卡片（如傳情）",
        "合作學校、卡片廠商、預購、投遞、分類交換",
        ProjectType.SALE,
        "投遞開始",
        (
            ("邀請合作學校", -152, 1),
            ("卡片設計確認", -74, 1),
            ("卡片廠商確認", -67, 1),
            ("宣傳貼文發布", -46, 1),
            ("預購期間", -44, 8),
            ("收款", -35, 2),
            ("投遞箱製作完成", -11, 1),
            ("須知貼文", -7, 1),
            ("發下卡片", -6, 1),
            ("現場販售", -3, 1),
            ("投遞期間", 0, 8),
            ("卡片分類分裝", 11, 2),
            ("各校交換", 13, 1),
        ),
        _SALE_STEPS,
    ),
    "ticketed": Flow(
        "售票活動（如舞會）",
        "表演報名、門票販售、彩排、發票、活動當天",
        ProjectType.REGISTRATION,
        "活動當天",
        (
            ("總召會議", -150, 1),
            ("廠商面談", -149, 1),
            ("表演報名開放", -103, 1),
            ("表演報名截止", -80, 1),
            ("表演資訊截止", -65, 1),
            ("統計表演與工作票", -53, 4),
            ("門票販售", -47, 10),
            ("收款", -38, 2),
            ("倒數貼文開始", -29, 1),
            ("廠商會議", -19, 1),
            ("彩排", -13, 1),
            ("發下門票", -5, 1),
            ("工作人員會議", -3, 1),
            ("活動當天", 0, 1),
        ),
        (
            ("建立表演報名問卷", "survey"),
            ("發布活動公告", "announcement"),
            ("連結門票商品分類", "link_category"),
            ("催繳門票款項", "payment_reminder"),
            ("寄表演團體通知", "survey_email"),
            ("活動前提醒", "calendar_email"),
            ("連結活動預算", "budget_node"),
            ("活動成果紀錄", None),
        ),
    ),
    "report": Flow(
        "施政月報",
        "各部門整理、發布月報",
        ProjectType.GENERAL,
        "發布日",
        (("各部門資料整理", -2, 1), ("月報發布", 0, 1)),
        (("整理各部門施政", None), ("發布月報公告", "announcement")),
    ),
}


def flow_for(key: str) -> Flow:
    return FLOWS.get(key, FLOWS[ProjectType.GENERAL])


def milestone_times(
    offset: int, days: int, anchor: date | None
) -> tuple[datetime | None, datetime | None]:
    """單日項目排在中午，跨日項目從第一天早上到最後一天下午（台北時間）。"""
    if anchor is None:
        return None, None
    day = anchor + timedelta(days=offset)
    if days <= 1:
        return datetime.combine(day, time(12), tzinfo=TAIPEI), None
    last = day + timedelta(days=days - 1)
    return (
        datetime.combine(day, time(8), tzinfo=TAIPEI),
        datetime.combine(last, time(17), tzinfo=TAIPEI),
    )


# 類型範本產生、尚未排日期的里程碑名稱（含舊版範本），套用新流程時可安全替換。
TEMPLATE_LABELS = {
    "開放預購",
    "預購截止",
    "繳費截止",
    "發放取貨",
    "報名開始",
    "報名截止",
    "活動當天",
    "書審截止",
    "面試期間",
    "錄取公布",
    "第一次召集",
    "開會時間",
    "期限",
    *(label for key in ProjectType for label, _, _ in FLOWS[key].milestones),
}
