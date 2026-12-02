import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { PermissionTemplates } from "./PermissionTemplates";

it("預覽範本與全站範圍，加入時保留原有權限", async () => {
  const onChange = vi.fn();
  const user = userEvent.setup();
  render(<PermissionTemplates selected={["org:view_members"]} onChange={onChange} permCodes={[
    { category: "校園營運", group: "活動", code: "project:manage", label: "管理活動", desc: "" },
  ]} />);
  await user.selectOptions(screen.getByLabelText("權限範本"), "activity");
  expect(screen.getByText("可管理所有活動")).toBeInTheDocument();
  expect(screen.getByText("管理活動")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "加入範本權限" }));
  expect(onChange).toHaveBeenCalledWith(["org:view_members", "project:manage"]);
});

it("權限目錄缺項時不會套用不完整範本", async () => {
  const onChange = vi.fn();
  const user = userEvent.setup();
  render(<PermissionTemplates selected={[]} onChange={onChange} permCodes={[]} />);
  await user.selectOptions(screen.getByLabelText("權限範本"), "documents");
  expect(screen.getByRole("alert")).toHaveTextContent("部分權限目前無法使用");
  expect(screen.getByRole("button", { name: "加入範本權限" })).toBeDisabled();
  expect(onChange).not.toHaveBeenCalled();
});
