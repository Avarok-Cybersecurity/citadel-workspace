import type React from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Initialize workspace's secret field: the claim code or the master password. Moved verbatim out of WorkspaceInitializationModal. */
export function WorkspaceMasterPasswordField({ value, onChange, disabled, prefilled, hosted }: {
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  disabled: boolean;
  /** Filled in with this workspace's claim code (use-claim-code-prefill). */
  prefilled: boolean;
  /** A workspace this site hosts: its creator holds a claim code and never had a master password. */
  hosted: boolean;
}): JSX.Element {
  return (
    <div className="space-y-2">
        <Label htmlFor="masterPassword" className="text-foreground/80">
            {hosted ? "Claim code" : "Claim code or workspace master password"}
        </Label>
        <Input
            id="masterPassword"
            autoComplete="off"
            name="masterPassword"
            type="password"
            value={value}
            onChange={onChange}
            className="bg-surface text-foreground"
            placeholder={hosted ? "The claim code you were shown" : "The server's WORKSPACE_MASTER_PASSWORD"}
            disabled={disabled}
        />
        {/* NOT "contact your workspace administrator", which
            is what this said. On a server nobody has claimed
            there is no administrator to contact — this prompt is
            how the first one comes to exist. */}
        <p className="text-xs text-muted-foreground">
            {prefilled
                ? "Filled in with this workspace's claim code."
                : "Not the password you chose when you created your account."}
        </p>
    </div>
  );
}
