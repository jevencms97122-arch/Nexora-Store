import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { POCKETBASE_URL } from "../lib/config";
import { isNewerVersion } from "../lib/format";
import { android, inTauri, isAndroid, native } from "../lib/native";

export type UpdateStatus = "idle" | "checking" | "uptodate" | "available" | "downloading" | "installing" | "error";

interface UpdaterValue {
  status: UpdateStatus;
  version: string | null;
  notes: string | null;
  /** 0..1 while downloading, -1 when the size is unknown. */
  progress: number;
  error: string | null;
  check(): Promise<void>;
  install(): Promise<void>;
}

const Ctx = createContext<UpdaterValue | null>(null);

/** Folder (in the data dir's `library/`) where the store's own APK is downloaded. */
const SELF_ID = "nexora-store-update";
/** Coming back to the store re-checks, at most this often. */
const RECHECK_MS = 10 * 60 * 1000;

interface AndroidRelease {
  version: string;
  url: string;
  notes: string;
}

/** Newest Android build of the store, published in the PocketBase `store_releases` collection. */
async function latestAndroidRelease(): Promise<AndroidRelease | null> {
  const filter = encodeURIComponent('platform="android"');
  const res = await fetch(
    `${POCKETBASE_URL}/api/collections/store_releases/records?filter=${filter}&sort=-created&perPage=1&skipTotal=1`,
    { signal: AbortSignal.timeout(15_000) },
  );
  if (!res.ok) throw new Error(`Serveur de mises à jour indisponible (${res.status})`);
  const item = ((await res.json()) as { items: { id: string; version: string; apk: string; notes?: string }[] }).items[0];
  if (!item?.apk || !item.version) return null;
  return {
    version: item.version,
    url: `${POCKETBASE_URL}/api/files/store_releases/${item.id}/${encodeURIComponent(item.apk)}`,
    notes: item.notes ?? "",
  };
}

/**
 * Keeps Nexora Store up to date.
 * Windows: GitHub Releases, installed when the user asks. Android: PocketBase, installed on its own
 * as soon as it is found, at every start and every return to the app.
 */
export function UpdaterRoot({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [version, setVersion] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const update = useRef<Update | null>(null);
  const release = useRef<AndroidRelease | null>(null);
  const busy = useRef(false);
  const lastCheck = useRef(0);

  /** True when an update was found. */
  const lookup = useCallback(async () => {
    if (!inTauri) return false;
    setStatus("checking");
    setError(null);
    lastCheck.current = Date.now();
    try {
      let found: { version: string; notes: string | null } | null = null;
      if (isAndroid) {
        const latest = await latestAndroidRelease();
        release.current = latest && isNewerVersion(latest.version, await getVersion()) ? latest : null;
        if (release.current) found = { version: release.current.version, notes: release.current.notes || null };
      } else {
        update.current = await check();
        if (update.current) found = { version: update.current.version, notes: update.current.body ?? null };
      }
      if (found) {
        setVersion(found.version);
        setNotes(found.notes);
        setStatus("available");
        return true;
      }
      setStatus("uptodate");
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
      setStatus("error");
    }
    return false;
  }, []);

  const installAndroid = useCallback(async () => {
    const found = release.current;
    if (!found) return;
    setStatus("downloading");
    setProgress(0);
    let path = "";
    try {
      const file = await native.downloadPackage(SELF_ID, found.url, `nexora-store-${found.version}.apk`, ({ done, total }) =>
        setProgress(total ? done / total : -1),
      );
      path = file.path;
      setStatus("installing");
      // Android closes the store to replace it: the user opens it again on the new version.
      await android.installApk(path);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
      setStatus("error");
    } finally {
      if (path) await native.removeFiles([path]).catch(() => {});
    }
  }, []);

  const install = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      if (isAndroid) return await installAndroid();
      const found = update.current;
      if (!found) return;
      setStatus("downloading");
      setProgress(0);
      let total = 0;
      let done = 0;
      await found.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        else if (e.event === "Progress") {
          done += e.data.chunkLength;
          setProgress(total ? done / total : -1);
        }
      });
      await relaunch();
    } catch (e) {
      setError(String(e));
      setStatus("error");
    } finally {
      busy.current = false;
    }
  }, [installAndroid]);

  const run = useCallback(async () => {
    if (busy.current) return;
    await lookup();
  }, [lookup]);

  /** Android: look for an update and install it right away. */
  const autoUpdate = useCallback(async () => {
    if (busy.current) return;
    if (await lookup()) await install();
  }, [lookup, install]);

  // Check at startup (silently on Windows, with the install on Android).
  useEffect(() => {
    if (isAndroid) {
      // A previous update that was interrupted leaves its APK behind.
      void native.deleteAppFiles(SELF_ID).catch(() => {});
      void autoUpdate();
    } else void run();
  }, [run, autoUpdate]);

  // Android keeps the store in memory: opening it again from the home screen only brings it back.
  useEffect(() => {
    if (!isAndroid) return;
    const onShow = () => {
      if (document.visibilityState === "visible" && Date.now() - lastCheck.current > RECHECK_MS) void autoUpdate();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [autoUpdate]);

  const value = useMemo<UpdaterValue>(
    () => ({ status, version, notes, progress, error, check: run, install }),
    [status, version, notes, progress, error, run, install],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useUpdater() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useUpdater must be used inside <UpdaterRoot>");
  return ctx;
}
