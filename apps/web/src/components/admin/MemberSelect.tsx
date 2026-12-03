"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import Combobox, { type ComboboxOption } from "@/components/ui/Combobox";

export type MemberSelectUser = {
  id: string;
  display_name: string;
  email: string;
  student_id?: string | null;
  positions?: Array<{ id: string }>;
};

type Props = {
  users: MemberSelectUser[];
  value: string;
  onChange: (userId: string) => void;
  searchUsers: (keyword: string) => Promise<MemberSelectUser[]>;
  filterUser?: (user: MemberSelectUser) => boolean;
  placeholder: string;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
};

function toOption(user: MemberSelectUser): ComboboxOption {
  const details = [user.student_id ? `學號 ${user.student_id}` : "", user.email]
    .filter(Boolean)
    .join(" · ");
  return {
    value: user.id,
    label: user.display_name,
    description: details,
    keywords: user.student_id ?? "",
  };
}

/** 管理頁共用的單一成員搜尋選單。 */
export default function MemberSelect({
  users,
  value,
  onChange,
  searchUsers,
  filterUser,
  placeholder,
  ariaLabel,
  disabled = false,
  className = "",
}: Props) {
  const [query, setQuery] = useState("");
  const [remoteUsers, setRemoteUsers] = useState<MemberSelectUser[]>([]);
  const [searchState, setSearchState] = useState<"idle" | "loading" | "error" | "ready">("idle");
  const [selectedOption, setSelectedOption] = useState<ComboboxOption | null>(null);
  const searchUsersRef = useRef(searchUsers);

  useEffect(() => {
    searchUsersRef.current = searchUsers;
  }, [searchUsers]);

  useEffect(() => {
    const keyword = query.trim();
    if (keyword.length < 2) {
      setRemoteUsers([]);
      setSearchState("idle");
      return undefined;
    }

    let cancelled = false;
    setSearchState("loading");
    const timer = window.setTimeout(() => {
      void searchUsersRef.current(keyword)
        .then((results) => {
          if (cancelled) return;
          setRemoteUsers(results);
          setSearchState("ready");
        })
        .catch(() => {
          if (cancelled) return;
          setRemoteUsers([]);
          setSearchState("error");
        });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const options = useMemo(() => {
    const byId = new Map<string, ComboboxOption>();
    for (const user of [...users, ...remoteUsers]) {
      if (filterUser && !filterUser(user)) continue;
      byId.set(user.id, toOption(user));
    }
    if (value && selectedOption?.value === value && !byId.has(value)) {
      byId.set(value, selectedOption);
    }
    return Array.from(byId.values());
  }, [filterUser, remoteUsers, selectedOption, users, value]);

  const queryText = query.trim().toLocaleLowerCase();
  const hasMatches = queryText.length > 0 && options.some((option) =>
    `${option.label} ${option.description ?? ""} ${option.keywords ?? ""}`
      .toLocaleLowerCase()
      .includes(queryText),
  );
  const statusMessage = !queryText || hasMatches
    ? null
    : searchState === "loading"
      ? "搜尋中…"
      : searchState === "error"
        ? "搜尋失敗，請稍後再試。"
        : queryText.length < 2
          ? "輸入至少 2 個字搜尋姓名、電子郵件地址或學號。"
          : "找不到符合的成員。";

  return (
    <div className={`group min-w-0 ${className}`}>
      <Combobox
        value={value}
        onChange={(nextValue) => {
          setSelectedOption(nextValue ? options.find((option) => option.value === nextValue) ?? null : null);
          onChange(nextValue);
        }}
        onSearch={(nextQuery) => {
          setQuery(nextQuery);
          setRemoteUsers([]);
          setSearchState(nextQuery.trim().length >= 2 ? "loading" : "idle");
        }}
        options={options}
        placeholder={placeholder}
        ariaLabel={ariaLabel}
        clearable
        disabled={disabled}
        maxHeight="16rem"
        className="w-full"
      />
      {statusMessage && (
        <p
          className={`mt-1 hidden text-xs group-focus-within:block ${searchState === "error" ? "text-danger!" : "text-fg-muted!"}`}
          role={searchState === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          {statusMessage}
        </p>
      )}
    </div>
  );
}
