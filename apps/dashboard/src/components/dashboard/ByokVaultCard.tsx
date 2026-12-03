import { KeyRound, Loader2, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  useRemoveByokKeyMutation,
  useSaveByokKeyMutation,
} from "../../store/authApi";
import { Button } from "../ui/Button";

function extractApiError(err: unknown, fallback: string): string {
  return (err as { data?: { error?: string } })?.data?.error ?? fallback;
}

export function ByokVaultCard({ hasCustomKey }: { hasCustomKey: boolean }) {
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [byokMessage, setByokMessage] = useState<string | null>(null);
  const [byokError, setByokError] = useState<string | null>(null);

  const [saveByokKey, { isLoading: isSavingKey }] = useSaveByokKeyMutation();
  const [removeByokKey, { isLoading: isRemovingKey }] =
    useRemoveByokKeyMutation();

  const handleSaveByok = async (e: FormEvent) => {
    e.preventDefault();
    setByokMessage(null);
    setByokError(null);
    try {
      await saveByokKey({ apiKey: apiKeyInput }).unwrap();
      setApiKeyInput("");
      setByokMessage("Gemini API key verified, encrypted, and activated.");
    } catch (err) {
      setByokError(extractApiError(err, "Failed to validate Gemini API key."));
    }
  };

  const handleRemoveByok = async () => {
    setByokMessage(null);
    setByokError(null);
    try {
      await removeByokKey().unwrap();
      setByokMessage("Custom Gemini API key removed.");
    } catch (err) {
      setByokError(extractApiError(err, "Failed to remove Gemini API key."));
    }
  };

  return (
    <section className="rounded-[8px] border border-[#ebebeb] bg-[#ffffff] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ebebeb] pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-[6px] border border-[#ebebeb] bg-[#fafafa] text-[#171717]">
            <KeyRound className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-[14px] font-semibold text-[#171717]">
              Bring Your Own Gemini API Key (BYOK)
            </h2>
            <p className="text-[12px] text-[#666666]">
              Encrypted at rest with AES-256-GCM and decrypted only in-memory
              during worker diagnosis runs.
            </p>
          </div>
        </div>

        <span
          className={`inline-flex h-5 items-center rounded-full px-2.5 text-[12px] font-medium ${
            hasCustomKey
              ? "bg-[#eff6ff] text-[#0070f3]"
              : "bg-[#f2f2f2] text-[#666666]"
          }`}
        >
          {hasCustomKey ? "Active (BYOK Unlimited)" : "Free Tier"}
        </span>
      </div>

      <form
        onSubmit={handleSaveByok}
        className="mt-4 flex flex-col gap-2 sm:flex-row"
      >
        <input
          type="password"
          value={apiKeyInput}
          onChange={(e) => setApiKeyInput(e.target.value)}
          placeholder="AIzaSy..."
          required
          minLength={10}
          className="h-[36px] flex-1 rounded-[6px] border border-[#ebebeb] bg-[#ffffff] px-3 text-[13px] text-[#171717] placeholder:text-[#8f8f8f] focus:border-[#c9c9c9] focus:outline-none"
        />
        <Button
          type="submit"
          variant="primary"
          disabled={isSavingKey}
          className="h-[36px] px-4"
        >
          {isSavingKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          Validate &amp; Save Key
        </Button>
        {hasCustomKey ? (
          <Button
            variant="danger"
            onClick={() => void handleRemoveByok()}
            disabled={isRemovingKey}
            className="h-[36px]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Remove
          </Button>
        ) : null}
      </form>

      {byokMessage ? (
        <p className="mt-3 text-[12px] font-medium text-[#0070f3]">
          {byokMessage}
        </p>
      ) : null}
      {byokError ? (
        <p className="mt-3 text-[12px] text-[#b91c1c]">{byokError}</p>
      ) : null}
    </section>
  );
}
