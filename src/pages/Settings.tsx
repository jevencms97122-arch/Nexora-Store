import { Check, FolderOpen, Monitor, Moon, Palette, Sun } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Modal } from "../components/Modal";
import { Button, Segmented } from "../components/ui";
import { inTauri, isAndroid, native, THIS_DEVICE } from "../lib/native";
import { useNav } from "../state/nav";
import { useStore } from "../state/store";
import { ACCENT_PRESETS, DEFAULT_ACCENT, useAccent, type ThemeChoice } from "../state/theme";
import { useToast } from "../state/toast";
import { useUpdater } from "../state/updater";

function AdminLogin() {
  const { provider, login, logout } = useStore();
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  if (provider.canEdit) {
    return (
      <div className="flex items-center justify-between gap-4">
        <div className="text-sm">
          <span className="font-medium">Administrateur connecté.</span>{" "}
          <span className="text-muted">Tu peux ajouter, modifier et supprimer des apps.</span>
        </div>
        <Button variant="secondary" size="sm" onClick={logout}>
          Se déconnecter
        </Button>
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await login(email.trim(), password);
      setPassword("");
      toast("Connecté en administrateur", "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2.5">
      <div className="text-sm font-medium">Connexion administrateur</div>
      <div className="text-xs text-muted">Nécessaire pour publier des apps. Les autres personnes peuvent seulement les installer.</div>
      <input
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        type="email"
        autoComplete="username"
        aria-label="E-mail"
        placeholder="E-mail"
        className="input"
      />
      <input
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        type="password"
        autoComplete="current-password"
        aria-label="Mot de passe"
        placeholder="Mot de passe"
        className="input"
      />
      <Button type="submit" size="sm" disabled={busy || !email || !password} className="self-end">
        Se connecter
      </Button>
    </form>
  );
}

export function SettingsModal({ theme, setTheme }: { theme: ThemeChoice; setTheme(t: ThemeChoice): void }) {
  const { settingsOpen, setSettingsOpen } = useNav();
  const { provider, installs } = useStore();
  const toast = useToast();
  const updater = useUpdater();
  const [accent, setAccent] = useAccent();
  const installedCount = Object.keys(installs).length;

  return (
    <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Paramètres" width="max-w-xl">
      <div className="flex flex-col gap-7 pb-3">
        <section>
          <h3 className="mb-2.5 text-[13px] font-medium text-muted">Apparence</h3>
          <Segmented
            id="theme"
            value={theme}
            onChange={setTheme}
            options={[
              { value: "system", label: "Système", icon: <Monitor className="size-4" /> },
              { value: "light", label: "Clair", icon: <Sun className="size-4" /> },
              { value: "dark", label: "Sombre", icon: <Moon className="size-4" /> },
            ]}
          />
        </section>

        <section>
          <h3 className="mb-2.5 text-[13px] font-medium text-muted">Couleur principale</h3>
          <div className="flex flex-wrap items-center gap-2.5">
            {ACCENT_PRESETS.map((c) => (
              <button
                key={c.hex}
                type="button"
                title={c.name}
                aria-label={c.name}
                aria-pressed={accent === c.hex}
                onClick={() => setAccent(c.hex)}
                className={`grid size-9 place-items-center rounded-full ring-offset-2 ring-offset-surface transition-shadow ${
                  accent === c.hex ? "ring-2 ring-fg" : "hover:ring-2 hover:ring-line"
                }`}
                style={{ background: c.hex }}
              >
                {accent === c.hex && <Check className="size-4 text-white" />}
              </button>
            ))}
            <label
              title="Couleur personnalisée"
              className="relative grid size-9 cursor-pointer place-items-center overflow-hidden rounded-full border border-dashed border-line text-muted hover:text-fg"
            >
              <Palette className="size-4" />
              <input
                type="color"
                value={accent}
                onChange={(e) => setAccent(e.target.value)}
                aria-label="Couleur personnalisée"
                className="absolute inset-0 cursor-pointer opacity-0"
              />
            </label>
            {accent !== DEFAULT_ACCENT && (
              <Button variant="secondary" size="sm" className="ml-1" onClick={() => setAccent(DEFAULT_ACCENT)}>
                Réinitialiser
              </Button>
            )}
          </div>
        </section>

        <section>
          <h3 className="mb-2.5 text-[13px] font-medium text-muted">Serveur du catalogue</h3>
          <div className="flex flex-col gap-3">
            <div className="text-sm">
              <div className="font-medium">{provider.label}</div>
              <div className="selectable text-xs text-muted">{provider.url}</div>
            </div>
            {!isAndroid && <AdminLogin />}
          </div>
        </section>

        <section>
          <h3 className="mb-2.5 text-[13px] font-medium text-muted">Stockage</h3>
          <div className="flex items-center justify-between gap-4">
            <div className="text-sm">
              {installedCount} installé{installedCount > 1 ? "s" : ""} sur {THIS_DEVICE}
            </div>
            {inTauri && !isAndroid && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => native.reveal("").catch((e) => toast(String(e), "error"))}
              >
                <FolderOpen className="size-4" /> Ouvrir le dossier
              </Button>
            )}
          </div>
        </section>

        {inTauri && (
          <section>
            <h3 className="mb-2.5 text-[13px] font-medium text-muted">Mises à jour de Nexora Store</h3>
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0 text-sm">
                {updater.status === "checking" && "Recherche de mises à jour…"}
                {updater.status === "uptodate" && "Nexora Store est à jour."}
                {updater.status === "idle" && "Vérifie si une nouvelle version est disponible."}
                {updater.status === "available" && (
                  <>
                    <span className="font-medium">Version {updater.version}</span> disponible
                  </>
                )}
                {updater.status === "downloading" &&
                  (updater.progress < 0 ? "Téléchargement…" : `Téléchargement… ${Math.round(updater.progress * 100)} %`)}
                {updater.status === "installing" && "Installation… Nexora Store va se fermer, rouvre-le ensuite."}
                {updater.status === "error" && (
                  <span className="text-red-500">
                    {isAndroid && updater.error ? updater.error : "Impossible de vérifier les mises à jour. Vérifie ta connexion."}
                  </span>
                )}
              </div>
              {updater.status === "available" ? (
                <Button size="sm" onClick={() => void updater.install()}>
                  {isAndroid ? "Mettre à jour" : "Mettre à jour et redémarrer"}
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={updater.status === "checking" || updater.status === "downloading" || updater.status === "installing"}
                  onClick={() => void updater.check()}
                >
                  Rechercher
                </Button>
              )}
            </div>
          </section>
        )}

        <p className="text-center text-xs text-muted">Nexora Store · version {__APP_VERSION__}</p>
      </div>
    </Modal>
  );
}
