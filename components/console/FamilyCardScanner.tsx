"use client";

import { useEffect, useEffectEvent, useId } from "react";

export function FamilyCardScanner({ onStudent, onError, onCameraError }: {
  onStudent: (id: string) => void;
  onError: (message: string) => void;
  onCameraError: () => void;
}) {
  const readerId = useId();
  const found = useEffectEvent(onStudent);
  const failed = useEffectEvent(onError);
  const cameraFailed = useEffectEvent(onCameraError);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let reading = false;
    let lastCode = "";
    let lastReadAt = 0;

    async function read(code: string) {
      if (signal.aborted || reading || (code === lastCode && Date.now() - lastReadAt < 3000)) return;
      reading = true;
      lastCode = code;
      lastReadAt = Date.now();
      try {
        const response = await fetch("/api/push/recipients/scan", {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }), signal,
        });
        const result = await response.json() as { id?: string; error?: string };
        if (signal.aborted) return;
        if (response.ok && typeof result.id === "string") found(result.id);
        else failed(result.error ?? "Could not read that card. Try again.");
      } catch {
        if (!signal.aborted) failed("Could not look up the card. Check the connection and scan again.");
      } finally {
        reading = false;
      }
    }

    const started = (async () => {
      const { Html5Qrcode } = await import("html5-qrcode");
      if (signal.aborted) return;
      const scanner = new Html5Qrcode(readerId);
      await scanner.start({ facingMode: "environment" }, { fps: 10 }, (code) => void read(code), () => {});
      return scanner;
    })().catch(() => { if (!signal.aborted) cameraFailed(); });

    return () => {
      controller.abort();
      // Camera permission may resolve after the operator switches back to search.
      void started.then((scanner) => scanner?.stop()).catch(() => {});
    };
  }, [readerId]);

  return <div id={readerId} className="mx-auto w-full max-w-sm overflow-hidden rounded-[var(--field-radius)]" />;
}
