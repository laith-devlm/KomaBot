import { Eye, EyeOff } from "@/components/icons";
import { useId, useState } from "react";
import { t } from "@/lib/i18n";

export function AccountEmail({ email }: { email: string }) {
  return <RevealEmail key={email} email={email} />;
}

function RevealEmail({ email }: { email: string }) {
  const [shown, setShown] = useState(false);
  const valueId = useId();
  const label = `${t(shown ? "connectionDetail.hide" : "connectionDetail.reveal")}: ${t("email.address")}`;
  const Icon = shown ? EyeOff : Eye;
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 align-middle">
      <bdi id={valueId} dir="ltr" className="min-w-0 break-all">{shown ? email : "••••@••••"}</bdi>
      <button type="button" className="ui-icon-button shrink-0 rounded-full" aria-label={label} title={label}
        aria-controls={valueId} onClick={() => setShown((value) => !value)}>
        <Icon size={14} aria-hidden="true" />
      </button>
    </span>
  );
}
