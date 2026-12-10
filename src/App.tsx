import { onBackButtonPress } from "@tauri-apps/api/app";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { AlertTriangle, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EmptyState, LoadingSkeleton } from "./components/EmptyState";
import { BottomTabs, TopBar } from "./components/TopBar";
import { isApkPath, isImagePath, isPackagePath } from "./lib/format";
import { android, isAndroid, onFileDrop } from "./lib/native";
import { useIsPhone } from "./lib/useMedia";
import { AppDetail } from "./pages/AppDetail";
import { AppFormHost } from "./pages/AppForm";
import { Discover } from "./pages/Discover";
import { AndroidLaunchScreen } from "./pages/Launcher";
import { Library } from "./pages/Library";
import { SearchResults } from "./pages/SearchResults";
import { SettingsModal } from "./pages/Settings";
import { NavRoot, useNav } from "./state/nav";
import { StoreProviderRoot, useStore } from "./state/store";
import { UpdaterRoot, useUpdater } from "./state/updater";
import { useTheme } from "./state/theme";
import { ToastRoot } from "./state/toast";

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ToastRoot>
        <StoreProviderRoot>
          <NavRoot>
            <UpdaterRoot>
              <Shell />
            </UpdaterRoot>
          </NavRoot>
        </StoreProviderRoot>
      </ToastRoot>
    </MotionConfig>
  );
}

/** Android back button: closes what is open, then leaves the store in the background. */
function useBackButton() {
  const nav = useNav();
  const latest = useRef(nav);
  latest.current = nav;

  useEffect(() => {
    if (!isAndroid) return;
    const listener = onBackButtonPress(() => {
      const { settingsOpen, setSettingsOpen, form, closeForm, detail, closeApp, query, setQuery, tab, setTab } = latest.current;
      if (settingsOpen) setSettingsOpen(false);
      else if (form) closeForm();
      else if (detail) closeApp();
      else if (query) setQuery("");
      else if (tab !== "store") setTab("store");
      else void android.moveToBack();
    });
    return () => void listener.then((l) => l.unregister());
  }, []);
}

/** Android: the store replaces itself, so it says what is happening before it closes. */
function StoreUpdateScreen() {
  const updater = useUpdater();
  if (!isAndroid || (updater.status !== "downloading" && updater.status !== "installing")) return null;
  const pct = updater.status === "downloading" && updater.progress >= 0 ? Math.round(updater.progress * 100) : null;
  return (
    <div className="fixed inset-0 z-[90] grid place-items-center bg-bg p-8 text-center">
      <div className="flex max-w-xs flex-col items-center gap-4">
        <Download className="size-10 text-accent" />
        <div>
          <div className="font-display text-xl font-semibold">Mise à jour de Nexora Store</div>
          <p className="mt-1 text-sm text-muted">
            {updater.status === "installing"
              ? `Installation de la version ${updater.version}… Nexora Store va se fermer : rouvre-le ensuite.`
              : `Téléchargement de la version ${updater.version}${pct !== null ? ` : ${pct} %` : "…"}`}
          </p>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label="Progression">
          {pct !== null ? (
            <div className="h-full rounded-full bg-accent transition-[width] duration-150" style={{ width: `${pct}%` }} />
          ) : (
            <div className="h-full w-1/3 animate-pulse rounded-full bg-accent" />
          )}
        </div>
      </div>
    </div>
  );
}

function Shell() {
  const { tab, query, detail, openForm } = useNav();
  const { ready, error, provider } = useStore();
  const [theme, setTheme] = useTheme();
  const [dropping, setDropping] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const phone = useIsPhone();
  useBackButton();

  const view = query.trim() ? "search" : tab;

  // Dropping an app or images anywhere opens the add form with them.
  useEffect(
    () =>
      onFileDrop((e) => {
        const useful = provider.canEdit && e.paths.some((p) => isPackagePath(p) || isApkPath(p) || isImagePath(p));
        if (e.type === "enter" || e.type === "over") setDropping(useful);
        else {
          setDropping(false);
          if (e.type === "drop" && useful) openForm(null, e.paths);
        }
      }),
    [provider, openForm],
  );

  let page;
  if (!ready) page = <LoadingSkeleton />;
  else if (error)
    page = (
      <EmptyState
        icon={<AlertTriangle className="size-11" strokeWidth={1.6} />}
        title="Impossible de charger le store"
        text={error}
      />
    );
  else if (view === "search") page = <SearchResults />;
  else if (view === "library") page = <Library />;
  else page = <Discover />;

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <main className="relative min-h-0 flex-1">
        <motion.div ref={scroller} layoutScroll className="h-full overflow-y-auto">
          <AnimatePresence mode="wait" initial={false} onExitComplete={() => scroller.current?.scrollTo({ top: 0 })}>
            <motion.div
              key={ready ? view : "loading"}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15, ease: "easeOut" }}
            >
              {page}
            </motion.div>
          </AnimatePresence>
        </motion.div>

        <AnimatePresence>{detail && <AppDetail key={detail.id} id={detail.id} layoutKey={detail.key} />}</AnimatePresence>
      </main>
      {phone && <BottomTabs />}

      <AppFormHost />
      <SettingsModal theme={theme} setTheme={setTheme} />
      {isAndroid && <AndroidLaunchScreen />}
      <StoreUpdateScreen />

      <AnimatePresence>
        {dropping && (
          <motion.div
            className="pointer-events-none fixed inset-0 z-[60] p-4"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
          >
            <div className="grid h-full place-items-center rounded-[32px] border-2 border-dashed border-accent bg-bg/90">
              <div className="flex flex-col items-center gap-4 text-center">
                <Download className="size-10 text-accent" />
                <div>
                  <div className="font-display text-2xl font-semibold">Dépose pour ajouter à Nexora</div>
                  <div className="mt-1 text-sm text-muted">Un fichier .exe, .msi, .zip ou .apk, et ses images</div>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
