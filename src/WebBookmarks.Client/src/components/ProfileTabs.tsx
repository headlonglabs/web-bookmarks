import type { OpenMultipleMode } from '../lib/openMultiplePreference';
import OpenMultipleIndicator from './OpenMultipleIndicator';

interface Props {
    profiles: string[];
    disabledProfiles: Set<string>;
    activeProfile: string;
    onProfileChange: (profile: string) => void;
    openMultipleMode: OpenMultipleMode;
}

// Row of clickable profile tabs (primary UX for switching the active profile).
export default function ProfileTabs({
    profiles,
    disabledProfiles,
    activeProfile,
    onProfileChange,
    openMultipleMode,
}: Props) {
    const visible = profiles.filter((p) => !disabledProfiles.has(p));
    return (
        <div className="profile-tabs">
            <div className="profile-tab-group">
                {visible.length > 1 &&
                    visible.map((p) => (
                        <button
                            key={p}
                            className={`profile-tab${p === activeProfile ? ' profile-tab-active' : ''}`}
                            onClick={() => onProfileChange(p)}
                        >
                            {p}
                        </button>
                    ))}
            </div>
            <OpenMultipleIndicator mode={openMultipleMode} />
        </div>
    );
}
