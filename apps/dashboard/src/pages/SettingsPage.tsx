import { Shield } from "lucide-react";
import { ByokVaultCard } from "../components/dashboard/ByokVaultCard";
import { GuardrailsSettingsCard } from "../components/dashboard/GuardrailsSettingsCard";
import { useGetMeQuery } from "../store/authApi";

export function SettingsPage() {
  const { data: me } = useGetMeQuery();

  if (!me) {
    return null;
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-6 py-8">
      <div>
        <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[#171717]">
          Settings
        </h1>
        <p className="mt-1 text-[14px] text-[#666666]">
          Manage your AES-256-GCM BYOK Gemini API key and repository guardrail
          rules.
        </p>
      </div>

      <ByokVaultCard hasCustomKey={me.user.hasCustomKey} />

      <section id="rules" className="space-y-3">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-[#171717]" />
          <h2 className="text-[14px] font-semibold text-[#171717]">
            Installation Guardrails &amp; Protected Paths
          </h2>
        </div>

        {me.installations.length === 0 ? (
          <div className="rounded-[8px] border border-[#ebebeb] bg-[#ffffff] p-6 text-[13px] text-[#666666]">
            No GitHub App installations linked to your account yet.
          </div>
        ) : (
          <div className="space-y-4">
            {me.installations.map((inst) => (
              <GuardrailsSettingsCard
                key={inst.installationId}
                installation={inst}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
