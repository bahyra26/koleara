"use client";

import {
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import type { Id } from "@/convex/_generated/dataModel";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Notice } from "@/components/ui/Notice";
import { useAuth } from "@/features/auth/useAuth";

type ProofFormProps = {
  onSubmitProof: (args: {
    proofName: string;
    proofStorageId: Id<"_storage">;
  }) => Promise<{ ok: boolean; error?: string }>;
};

export function ProofForm({ onSubmitProof }: ProofFormProps) {
  const { uploadFile } = useAuth();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setSelectedFile(file);
    setError(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    if (file && file.type.startsWith("image/")) {
      setPreviewUrl(URL.createObjectURL(file));
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    if (!selectedFile) {
      setError("Select your QRIS transfer receipt image or PDF first.");
      return;
    }

    setSubmitting(true);
    const uploaded = await uploadFile(selectedFile);
    if (!uploaded.ok) {
      setSubmitting(false);
      setError(uploaded.error);
      return;
    }

    const res = await onSubmitProof({
      proofName: uploaded.data.fileName,
      proofStorageId: uploaded.data.storageId,
    });
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error ?? "Failed to submit transfer receipt.");
    }
  };

  return (
    <Card>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <h3 className="text-base font-semibold text-[#263238]">
            Upload QRIS Transfer Receipt
          </h3>
          <p className="mt-1 text-xs text-[#4A5960]">
            Upload a clear screenshot or PDF of your completed transfer (JPG,
            PNG, WebP, or PDF, up to 5 MB). KOLEARA admins verify receipts to
            unlock session access.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <label
            htmlFor="proof-file-picker"
            className="text-sm font-medium text-[#263238]"
          >
            Receipt File
          </label>
          <input
            id="proof-file-picker"
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={handleFileChange}
            required
            className="block min-h-11 min-w-0 max-w-full w-full rounded-xl border border-[#7A8E9B] bg-white px-3 py-2 text-xs text-[#263238] file:mr-3 file:rounded-lg file:border-0 file:bg-[#285B7B] file:px-3.5 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-[#1E4761]"
          />
        </div>

        {previewUrl ? (
          <div className="overflow-hidden rounded-xl border border-[#CBD6DE] bg-[#F8FAFC] p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt="Selected transfer receipt preview"
              width={480}
              height={320}
              className="mx-auto max-h-56 w-full rounded-lg object-contain"
            />
          </div>
        ) : null}

        {error ? (
          <Notice tone="emphasis" role="alert">
            {error}
          </Notice>
        ) : null}

        <Button
          type="submit"
          fullWidth
          disabled={!selectedFile || submitting}
        >
          {submitting ? "Uploading Transfer Receipt..." : "Submit Transfer Receipt"}
        </Button>
      </form>
    </Card>
  );
}
