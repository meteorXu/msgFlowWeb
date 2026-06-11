"use client";

import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const DOMAINS = [
  "qq.com",
  "163.com",
  "126.com",
  "gmail.com",
  "outlook.com",
  "hotmail.com",
  "sina.com",
  "sohu.com",
  "foxmail.com",
  "139.com",
  "icloud.com",
  "yeah.net",
  "189.cn",
  "aliyun.com",
];

export function buildEmail(local: string, domain: string): string {
  if (!local || !domain) return "";
  return `${local}@${domain}`;
}

interface EmailInputProps {
  value: string;
  onChange: (email: string) => void;
  label?: string;
  required?: boolean;
  autoComplete?: string;
  id?: string;
}

export function EmailInput({
  value,
  onChange,
  label = "邮箱",
  required = true,
  autoComplete = "email",
  id,
}: EmailInputProps) {
  const reactId = useId();
  const fieldId = id || reactId;

  // Parse incoming value (when seeded externally) into local/domain
  const [hasInitialized, setHasInitialized] = useState(false);
  const [local, setLocal] = useState("");
  const [domain, setDomain] = useState(DOMAINS[0]);

  if (!hasInitialized && value && value.includes("@")) {
    const at = value.indexOf("@");
    const seedLocal = value.slice(0, at);
    const seedDomain = value.slice(at + 1);
    if (DOMAINS.includes(seedDomain)) {
      setLocal(seedLocal);
      setDomain(seedDomain);
    } else if (seedLocal) {
      setLocal(seedLocal);
    }
    setHasInitialized(true);
  } else if (!hasInitialized) {
    setHasInitialized(true);
  }

  function update(nextLocal: string, nextDomain: string) {
    setLocal(nextLocal);
    setDomain(nextDomain);
    onChange(buildEmail(nextLocal, nextDomain));
  }

  function handleLocalChange(e: React.ChangeEvent<HTMLInputElement>) {
    const cleaned = e.target.value.replace(/@/g, "").trim();
    update(cleaned, domain);
  }

  function handleDomainChange(e: React.ChangeEvent<HTMLSelectElement>) {
    update(local, e.target.value);
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={fieldId}>{label}</Label>
      <div className="flex items-stretch gap-1.5">
        <Input
          id={fieldId}
          type="text"
          inputMode="email"
          autoComplete={autoComplete}
          placeholder="邮箱前缀"
          value={local}
          onChange={handleLocalChange}
          required={required}
          className="h-10 flex-1 min-w-0"
        />
        <div className="flex items-center justify-center w-6 text-gray-400 text-sm select-none">
          @
        </div>
        <select
          aria-label="邮箱域名"
          value={domain}
          onChange={handleDomainChange}
          className="h-10 flex-1 min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          {DOMAINS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
