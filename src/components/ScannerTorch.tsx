import React, { useEffect, useRef, useState } from "react";

// Flashlight for the reel QR scanners (owner's rule, 3-Dec-2026): the flash switches on by
// itself when the camera opens, and a button turns it off / on again. Works where the browser
// lets a web page control the torch (Chrome on Android). Many Android phones open a back
// camera without a flash (wide / macro lens); then the back camera that has the flash is
// picked instead. iPhones do not allow it, so there the button is not shown.

type TorchTrack = MediaStreamTrack & {
  getCapabilities?: () => MediaTrackCapabilities & { torch?: boolean };
};

const hasTorch = (track?: TorchTrack | null) => {
  try {
    return Boolean((track?.getCapabilities?.() as any)?.torch);
  } catch {
    return false;
  }
};

async function setTorch(track: TorchTrack, on: boolean) {
  await track.applyConstraints({ advanced: [{ torch: on } as any] });
}

export function ScannerTorch({
  streamRef,
  videoRef,
  autoOn = true,
}: {
  streamRef: React.MutableRefObject<MediaStream | null>;
  videoRef: React.MutableRefObject<HTMLVideoElement | null>;
  autoOn?: boolean;
}) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const triedSwitch = useRef(false);

  const currentTrack = () => (streamRef.current?.getVideoTracks?.()[0] as TorchTrack | undefined) || null;

  // Another back camera that has a flash (Android phones with several back lenses).
  const switchToTorchCamera = async (): Promise<TorchTrack | null> => {
    if (!navigator.mediaDevices?.enumerateDevices) return null;
    const current = currentTrack();
    const currentId = current?.getSettings?.().deviceId;
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === "videoinput" && device.deviceId !== currentId);
    const back = devices.filter((device) => /back|rear|environment|0/i.test(device.label));
    for (const device of [...back, ...devices.filter((d) => !back.includes(d))]) {
      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: device.deviceId } }, audio: false });
        const track = stream.getVideoTracks()[0] as TorchTrack;
        if (!hasTorch(track)) { stream.getTracks().forEach((t) => t.stop()); continue; }
        // Use this camera for scanning: the page keeps reading the same video element.
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play().catch(() => undefined); }
        return track;
      } catch {
        stream?.getTracks().forEach((t) => t.stop());
      }
    }
    return null;
  };

  // Wait for the page to open the camera, then switch the flash on.
  useEffect(() => {
    let alive = true;
    let attempts = 0;
    const timer = window.setInterval(async () => {
      if (!alive) return;
      const track = currentTrack();
      if (!track || track.readyState !== "live") return;
      attempts += 1;
      // Some phones report the torch only a moment after the video starts.
      if (!hasTorch(track) && attempts < 6) return;
      window.clearInterval(timer);
      let usable: TorchTrack | null = hasTorch(track) ? track : null;
      if (!usable && !triedSwitch.current) {
        triedSwitch.current = true;
        usable = await switchToTorchCamera().catch(() => null);
      }
      if (!alive) return;
      setSupported(Boolean(usable));
      if (usable && autoOn) {
        try { await setTorch(usable, true); if (alive) setOn(true); } catch { /* user can tap the button */ }
      }
    }, 300);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  // Flash goes off with the camera; switch it off explicitly too when the scanner closes.
  useEffect(() => () => {
    const track = currentTrack();
    if (track && track.readyState === "live" && hasTorch(track)) setTorch(track, false).catch(() => undefined);
  }, []);

  const toggle = async () => {
    const track = currentTrack();
    if (!track) return;
    setBusy(true);
    try {
      await setTorch(track, !on);
      setOn(!on);
    } catch {
      setSupported(false);
    } finally {
      setBusy(false);
    }
  };

  if (supported === null) return <div className="mt-2 text-center text-xs font-semibold text-slate-500">Checking flash…</div>;
  if (!supported) return <div className="mt-2 text-center text-xs font-semibold text-slate-500">Flash not available on this phone / browser.</div>;
  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={busy}
      className={`mt-2 w-full rounded border-2 border-black px-3 py-2 text-sm font-black uppercase ${on ? "bg-yellow-300 text-black" : "bg-white text-black"} disabled:opacity-60`}
    >
      {on ? "🔦 Flash Off" : "🔦 Flash On"}
    </button>
  );
}
