export type AppKind = "game" | "app";
export type PackageType = "exe" | "msi" | "zip" | "apk";

/** The Android build of an app (APK). */
export interface AndroidPackage {
  /** Download URL of the APK, empty when there is none. */
  packagePath: string;
  packageName: string;
  packageSize: number;
  version: string;
  /** Android package name (com.studio.game): finds the app when it was installed outside the store. */
  appId: string;
}

/**
 * An app or game published in the store (mirrors the PocketBase `apps` collection).
 * `package*` and `version` describe the file for this device: the Windows file on a computer,
 * the APK on Android.
 */
export interface StoreApp {
  id: string;
  name: string;
  developer: string;
  description: string;
  kind: AppKind;
  category: string;
  version: string;
  packagePath: string;
  packageName: string;
  packageSize: number;
  packageType: PackageType;
  icon: string;
  screenshots: string[];
  featured: boolean;
  /** The app updates itself: the store never offers "Mettre à jour". */
  selfUpdate: boolean;
  /** Windows file (on a computer, the same as `packagePath`); kept for the edit form. */
  windowsPackagePath: string;
  android: AndroidPackage;
  created: string;
  updated: string;
}

/** What the add/edit form produces. Images may still point at `staging/`. */
export interface AppInput {
  name: string;
  developer: string;
  description: string;
  kind: AppKind;
  category: string;
  version: string;
  featured: boolean;
  selfUpdate: boolean;
  icon: string;
  screenshots: string[];
  /** Absolute path of a newly picked package; omitted to keep the current one. */
  packageSource?: string;
  /** Absolute path of a newly picked APK; omitted to keep the current one. */
  androidPackageSource?: string;
  /** Empty: same as `version`. */
  androidVersion: string;
  androidAppId: string;
}

/** An app installed on this device. On Android `launchPath` is the package name. */
export interface InstallRecord {
  appId: string;
  version: string;
  dir: string;
  launchPath: string;
  installedAt: string;
}

export interface Progress {
  done: number;
  total: number;
}

export type ProgressFn = (p: Progress) => void;
