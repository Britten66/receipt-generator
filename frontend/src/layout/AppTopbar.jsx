import { Zap, Gift } from "lucide-react";
import { supabase } from "../lib/supabase";
import { PALETTE_ENTRIES, PALETTE_KEYS } from "../lib/themes";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import NotificationsBell from "../features/notifications/NotificationsBell";
import NewDesignNotice from "../features/notifications/NewDesignNotice";
import { SHOW_TIP_EVENT, isStandalone } from "../features/install/homeScreen";
import { ProLockedButton } from "../features/billing/ProLock";
import { hasProAccess } from "../features/billing/proAccess";

export default function AppTopbar({
  darkMode, setDarkMode,
  profile, profileLoading,
  userEmail, avatarUrl,
  receipts,
  currentPalette, paletteExpanded, setPaletteExpanded,
  setPalette,
  setShowPlansModal, setShowProfileModal, setShowReferralModal,
  setShowBilling, setShowHelp, setShowTrash,
  userId, accountCreatedAt,
  onUpgradeClick,
}) {
  // Days left on the free Pro trial (profile function, from migration 024's
  // dates). 0 when there is no trial running.
  const trialDaysLeft = profile?.trial_days_left ?? 0;

  return (
    <header className="topbar">

      {/* Column 1: dark mode toggle + palette picker (Pro/Voice only, locked for free) */}
      <div className="topbar-left">
        <button className="dark-toggle" onClick={() => setDarkMode(!darkMode)}>
          {darkMode ? "Light" : "Dark"}
        </button>

        {!profileLoading && profile?.tier !== "pro" && profile?.tier !== "voice" && (
          <button className="btn btn-primary btn-upgrade-pill" onClick={() => setShowPlansModal(true)} aria-label="Upgrade">
            <Zap size={12} strokeWidth={1.75} className="upgrade-icon" />
            <span className="upgrade-text">Upgrade</span>
          </button>
        )}

        {/* Colour themes: free users see the picker in place, locked
            (features/billing/ProLock.jsx), instead of not seeing it at all. */}
        {!profileLoading && !hasProAccess(profile) && (
          <ProLockedButton source="themes_locked" onUpgrade={onUpgradeClick} className="palette-locked">
            <span className="palette-swatch palette-swatch-default" aria-hidden="true" />
            <span className="sr-only">Color themes</span>
          </ProLockedButton>
        )}

        {(profile?.tier === "pro" || profile?.tier === "voice") && (
          <div className="palette-picker" role="group" aria-label="Color palette">

            {(() => {
              const activeMeta = currentPalette ? PALETTE_ENTRIES.find(([k]) => k === currentPalette)?.[1] : null;
              const trigBg     = activeMeta ? (darkMode ? activeMeta.darkBg     : activeMeta.lightBg)     : null;
              const trigAccent = activeMeta ? (darkMode ? activeMeta.darkAccent : activeMeta.lightAccent) : null;
              return (
                <button
                  className={`palette-swatch palette-trigger${!activeMeta ? " palette-swatch-default" : ""}${paletteExpanded ? " palette-trigger-hidden" : ""}`}
                  style={activeMeta ? { background: `linear-gradient(135deg, ${trigBg} 50%, ${trigAccent} 50%)` } : undefined}
                  onClick={() => setPaletteExpanded(true)}
                  title="Choose color"
                  aria-label="Open color picker"
                  aria-expanded={paletteExpanded}
                />
              );
            })()}

            <div className={`palette-swatches${paletteExpanded ? " open" : ""}`}>
              <button
                className={`palette-swatch palette-swatch-default${!currentPalette ? " palette-swatch-active" : ""}`}
                onClick={() => { setPalette(null); setPaletteExpanded(false); }}
                title="Default"
                aria-pressed={!currentPalette}
                aria-label="Default palette"
              />
              {PALETTE_ENTRIES.map(([key, meta]) => {
                const bg     = darkMode ? meta.darkBg     : meta.lightBg;
                const accent = darkMode ? meta.darkAccent : meta.lightAccent;
                return (
                  <button
                    key={key}
                    className={`palette-swatch${currentPalette === key ? " palette-swatch-active" : ""}`}
                    style={{ background: `linear-gradient(135deg, ${bg} 50%, ${accent} 50%)` }}
                    onClick={() => { setPalette(key); setPaletteExpanded(false); }}
                    title={meta.label}
                    aria-pressed={currentPalette === key}
                    aria-label={`${meta.label} palette`}
                  />
                );
              })}
              <button
                className="palette-close-btn"
                onClick={() => setPaletteExpanded(false)}
                title="Close"
                aria-label="Close color picker"
              >✕</button>
            </div>
          </div>
        )}
      </div>

      {/* Column 2: date */}
      <div className="topbar-meta">
        {new Date().toLocaleDateString("en-CA", { weekday: "long", month: "short", day: "numeric" })}
      </div>

      {/* Column 3: referral + notifications + avatar dropdown */}
      <div className="topbar-right">
<button className="topbar-icon-btn" onClick={() => setShowReferralModal(true)} aria-label="Refer a friend" title="Refer a friend">
          <Gift size={18} strokeWidth={1.75} />
        </button>
        <NotificationsBell receipts={receipts} profile={profile} />
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              className="avatar-btn"
              aria-label="User menu"
              style={(profile?.tier === "pro" || profile?.tier === "voice") ? { border: "2px solid #D4AF37" } : undefined}
            >
              {avatarUrl
                ? <img src={avatarUrl} alt={userEmail} width={34} height={34} style={{ display: "block", objectFit: "cover" }} />
                : <div className="avatar-fallback">{userEmail[0] ? userEmail[0].toUpperCase() : "?"}</div>
              }
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="dropdown-content" sideOffset={8} align="end">
              <div className="dropdown-label">{userEmail}</div>
              <DropdownMenu.Separator className="dropdown-sep" />
              <DropdownMenu.Item className="dropdown-item" onSelect={() => setShowProfileModal(true)}>
                Profile &amp; Settings
              </DropdownMenu.Item>
              {/* Billing, Help and Trash live in the sidebar footer on desktop,
                  which is hidden on phones. Listing them here too means a
                  phone user can still manage or cancel a plan. */}
              {setShowBilling && (
                <DropdownMenu.Item className="dropdown-item" onSelect={() => setShowBilling(true)}>
                  Billing
                </DropdownMenu.Item>
              )}
              {setShowHelp && (
                <DropdownMenu.Item className="dropdown-item" onSelect={() => setShowHelp(true)}>
                  Help
                </DropdownMenu.Item>
              )}
              {setShowTrash && (
                <DropdownMenu.Item className="dropdown-item" onSelect={() => setShowTrash(true)}>
                  Trash
                </DropdownMenu.Item>
              )}
              {/* Phones only (CSS): the top bar has no room for the Dark button there. */}
              <DropdownMenu.Item className="dropdown-item dropdown-item-mobile" onSelect={() => setDarkMode(!darkMode)}>
                {darkMode ? "Light mode" : "Dark mode"}
              </DropdownMenu.Item>
              {/* Phones only (CSS), and not inside the installed app. */}
              {!isStandalone() && (
                <DropdownMenu.Item className="dropdown-item dropdown-item-mobile" onSelect={() => window.dispatchEvent(new Event(SHOW_TIP_EVENT))}>
                  Add to home screen
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Separator className="dropdown-sep" />
              <DropdownMenu.Item className="dropdown-item dropdown-item-danger" onSelect={() => supabase.auth.signOut()}>
                Sign Out
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      {/* A running trial says how long it has left, centred on its own row
          under the top bar's line, and opens the plans so subscribing before
          it ends is one tap away. */}
      {trialDaysLeft > 0 && (
        <div className="trial-strip">
          <button type="button" className="trial-badge" onClick={() => onUpgradeClick?.("trial_badge")} aria-haspopup="dialog">
            Pro trial: {trialDaysLeft} {trialDaysLeft === 1 ? "day" : "days"} left
          </button>
        </div>
      )}

      {/* One-time "new look" row for people who used the old design. */}
      {userId && <NewDesignNotice key={userId} userId={userId} accountCreatedAt={accountCreatedAt} />}

    </header>
  );
}
