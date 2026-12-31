import { LogOut } from "lucide-react";
import { useId, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { SCENE_SETTINGS, type SceneSetting } from "./sceneSettings";
import { useSceneSettingsStore } from "./sceneSettingsStore";
import { SETTINGS_COPY } from "./settingsCopy";
import { ThemeChoice } from "./ThemeChoice";

import { AccountInitials } from "@/features/account/AccountSlot";
import { openHostSignIn } from "@/features/host-vault/hostSignInStore";
import { AskUseBar, useAskAllowance } from "@/features/query-planner/AskNotice";
import { useAuth, type AuthSession } from "@/shared/auth/AuthProvider";
import { isLocalOnly } from "@/shared/auth/localOnly";
import { useDevModeStore } from "@/shared/config/devMode";
import { ROUTES } from "@/shared/config/routes";
import { isStaticMode } from "@/shared/config/staticMode";
import { getHost, isEmbedded } from "@/shared/host/currentHost";
import { useThemeStore } from "@/shared/lib/theme/themeStore";
import { Badge } from "@/shared/ui/primitives/badge";
import { Button } from "@/shared/ui/primitives/button";
import { CardDescription } from "@/shared/ui/primitives/card";
import { Slider } from "@/shared/ui/primitives/slider";
import { Switch } from "@/shared/ui/primitives/switch";

/** What the page may know when it decides which sections show. Add a field when a section needs one. */
export interface SettingsAbilities {
  /** Semantra runs inside another app (Obsidian), not a tab of its own. */
  embedded: boolean;
  /** The host supplies the theme, so the app's own theme choice does nothing. */
  hostTheme: boolean;
  /** This build has accounts (not the static demo and not the local-only store plugin). */
  accounts: boolean;
}

export const currentSettingsAbilities = (): SettingsAbilities => {
  const embedded = getHost().kind !== "browser";
  return { embedded, hostTheme: embedded, accounts: !isLocalOnly && !isStaticMode };
};

/** One Card on the Settings page. A feature adds a section by adding one line to `SETTINGS_SECTIONS`. */
export interface SettingsSection {
  id: string;
  title: string;
  component: () => React.ReactNode;
  visible: (abilities: SettingsAbilities) => boolean;
}

export const visibleSettingsSections = (
  sections: readonly SettingsSection[],
  abilities: SettingsAbilities,
): SettingsSection[] => sections.filter((section) => section.visible(abilities));

const ThemeSection = () => {
  const preference = useThemeStore((state) => state.preference);
  const systemTheme = useThemeStore((state) => state.systemTheme);
  const headingId = useId();
  const descriptionId = useId();
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        <h2 id={headingId} className="font-semibold leading-none tracking-tight">
          {SETTINGS_COPY.theme.heading}
        </h2>
        <CardDescription id={descriptionId}>{SETTINGS_COPY.theme.description}</CardDescription>
      </div>
      <div className="flex shrink-0 flex-col gap-2 sm:items-end">
        <ThemeChoice labelledBy={headingId} describedBy={descriptionId} />
        {preference === "system" ? (
          <p className="text-xs text-muted-foreground">{SETTINGS_COPY.theme.systemNow[systemTheme]}</p>
        ) : null}
      </div>
    </div>
  );
};

const DeveloperToolsSection = () => {
  const devMode = useDevModeStore((state) => state.devMode);
  const setDevMode = useDevModeStore((state) => state.setDevMode);
  const perfOverlay = useDevModeStore((state) => state.perfOverlayEnabled);
  const setPerfOverlay = useDevModeStore((state) => state.setPerfOverlayEnabled);
  const devHeadingId = useId();
  const devDescriptionId = useId();
  const perfHeadingId = useId();
  const perfDescriptionId = useId();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <h2 id={devHeadingId} className="font-semibold leading-none tracking-tight">
            {SETTINGS_COPY.developerTools.heading}
          </h2>
          <CardDescription id={devDescriptionId}>{SETTINGS_COPY.developerTools.description}</CardDescription>
        </div>
        <Switch
          checked={devMode}
          onCheckedChange={setDevMode}
          aria-labelledby={devHeadingId}
          aria-describedby={devDescriptionId}
        />
      </div>
      {devMode ? (
        <div className="flex flex-col gap-4 border-t pt-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <h3 id={perfHeadingId} className="text-sm font-medium leading-none">
              {SETTINGS_COPY.developerTools.perfOverlay.heading}
            </h3>
            <CardDescription id={perfDescriptionId}>{SETTINGS_COPY.developerTools.perfOverlay.description}</CardDescription>
          </div>
          <Switch
            checked={perfOverlay}
            onCheckedChange={setPerfOverlay}
            aria-labelledby={perfHeadingId}
            aria-describedby={perfDescriptionId}
          />
        </div>
      ) : null}
    </div>
  );
};

const SceneSettingRow = ({ setting }: { setting: SceneSetting }) => {
  const value = useSceneSettingsStore((state) => state.values[setting.key] ?? setting.default);
  const set = useSceneSettingsStore((state) => state.set);
  const headingId = useId();
  const descriptionId = useId();
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        <h3 id={headingId} className="text-sm font-medium leading-none">
          {setting.label}
        </h3>
        <CardDescription id={descriptionId}>{setting.description}</CardDescription>
      </div>
      {setting.kind === "switch" ? (
        <Switch
          checked={value === true}
          onCheckedChange={(on) => set(setting.key, on)}
          aria-labelledby={headingId}
          aria-describedby={descriptionId}
        />
      ) : (
        <div className="flex w-48 items-center gap-2">
          <Slider
            thumbLabel={setting.label}
            value={[Number(value)]}
            min={setting.min}
            max={setting.max}
            step={setting.step}
            onValueChange={([next]) => next !== undefined && set(setting.key, next)}
          />
          <span className="w-10 text-right text-xs text-muted-foreground">{setting.format(Number(value))}</span>
        </div>
      )}
    </div>
  );
};

/** The Scene's look settings, drawn from the shared list (also the Obsidian tab's). A setting hides while its `whileOn` switch is off. */
export const SceneSettingsSection = ({ settings = SCENE_SETTINGS }: { settings?: readonly SceneSetting[] }) => {
  const values = useSceneSettingsStore((state) => state.values);
  const shown = settings.filter((setting) => {
    const gate = setting.kind === "slider" ? setting.whileOn : undefined;
    return gate === undefined || values[gate] === true;
  });
  return (
    <div className="flex flex-col gap-4">
      <h2 className="font-semibold leading-none tracking-tight">{SETTINGS_COPY.scene.heading}</h2>
      {shown.map((setting) => (
        <SceneSettingRow key={setting.key} setting={setting} />
      ))}
    </div>
  );
};

const SignedInAccount = ({ session, signOut }: { session: AuthSession; signOut: () => Promise<void> }) => {
  const [allowance] = useAskAllowance();
  const [signingOut, setSigningOut] = useState(false);
  const { user } = session;
  const primaryName = user.name ?? user.email;
  const secondaryEmail = user.name && user.email ? user.email : null;

  const onSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-3">
          <h2 className="font-semibold leading-none tracking-tight">{SETTINGS_COPY.account.heading}</h2>
          <div className="flex items-center gap-3">
            <AccountInitials user={user} className="h-9 w-9 text-xs" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {primaryName ? <p className="truncate text-sm font-medium text-foreground">{primaryName}</p> : null}
                {allowance ? (
                  <Badge variant="secondary">{SETTINGS_COPY.account.plans[allowance.plan]}</Badge>
                ) : null}
              </div>
              {secondaryEmail ? <p className="truncate text-xs text-muted-foreground">{secondaryEmail}</p> : null}
            </div>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={signingOut}
          onClick={() => void onSignOut()}
          className="w-fit shrink-0 gap-1.5"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          {signingOut ? SETTINGS_COPY.account.signingOut : SETTINGS_COPY.account.signOut}
        </Button>
      </div>
      {allowance ? (
        <div className="flex flex-col gap-2 border-t pt-4">
          <h3 className="text-sm font-medium leading-none">{SETTINGS_COPY.account.askHeading}</h3>
          <AskUseBar share={allowance.share} />
        </div>
      ) : null}
    </div>
  );
};

const AccountSectionImpl = () => {
  const { session, loading, signOut } = useAuth();
  const location = useLocation();

  if (loading) {
    return <h2 className="font-semibold leading-none tracking-tight">{SETTINGS_COPY.account.heading}</h2>;
  }

  if (!session) {
    return (
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <h2 className="font-semibold leading-none tracking-tight">{SETTINGS_COPY.account.heading}</h2>
          <CardDescription>{SETTINGS_COPY.account.signedOutDescription}</CardDescription>
        </div>
        <Button asChild size="sm" className="w-fit shrink-0">
          <Link
            to={ROUTES.login}
            state={{ from: location }}
            onClick={(event) => {
              if (!isEmbedded()) return;
              event.preventDefault();
              openHostSignIn();
            }}
          >
            {SETTINGS_COPY.account.signIn}
          </Link>
        </Button>
      </div>
    );
  }

  return <SignedInAccount session={session} signOut={signOut} />;
};

const AccountSection = isLocalOnly ? () => null : AccountSectionImpl;

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { id: "account", title: SETTINGS_COPY.account.heading, component: AccountSection, visible: (a) => a.accounts },
  { id: "theme", title: SETTINGS_COPY.theme.heading, component: ThemeSection, visible: (a) => !a.hostTheme },
  { id: "scene", title: SETTINGS_COPY.scene.heading, component: () => <SceneSettingsSection />, visible: () => true },
  { id: "developer-tools", title: SETTINGS_COPY.developerTools.heading, component: DeveloperToolsSection, visible: () => true },
];
