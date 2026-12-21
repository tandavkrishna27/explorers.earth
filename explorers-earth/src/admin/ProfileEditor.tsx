import { useState } from 'react';
import type { DecisionRequest, Target } from '../../../tunes/shared/admin/contracts';
import type { AccountRecord, AccountType } from '../../../tunes/shared/admin/records';
import { handleRuleViolations } from '../../../tunes/shared/explorersReservedHandles';
import { DecisionReview, type Draft } from './DecisionReview';
import { Select } from './Common';

const titles = {
  edit_profile: 'Edit profile', change_type: 'Change account type', change_handle: 'Change username',
  verify: 'Verify account', revoke_verification: 'Revoke verification',
};
export type ProfileAction = keyof typeof titles;

type Props = {
  record: AccountRecord; action: ProfileAction; target: Target;
  basePath: string;
  close: () => void; apply: (request: DecisionRequest) => void;
};

function Difference({ label, current, proposed }: { label: string; current: string | null; proposed: string | null }) {
  if (current === proposed) return null;
  return <div className="stack tight">
    <strong>{label}</strong>
    <small className="prose">Current · {current || 'Not set'}</small>
    <p className="prose">New · {proposed || 'Not set'}</p>
  </div>;
}

export function ProfileEditor({ record, action, target, close, apply, basePath }: Props) {
  const [name, setName] = useState(record.name);
  const [about, setAbout] = useState(record.bio ?? '');
  const [type, setType] = useState<AccountType | null>(record.type);
  const [username, setUsername] = useState(record.handle ?? '');
  const displayName = name.trim();
  const bio = about.trim() || null;
  const handle = username.trim().toLowerCase();
  let draft: Draft | undefined;
  let fields;
  let changes;

  switch (action) {
    case 'edit_profile':
      if (displayName && displayName.length <= 200 && (bio?.length ?? 0) <= 5000 &&
        (record.name !== displayName || record.bio !== bio)) {
        draft = { action, change: { type: action, displayName, bio } };
      }
      fields = <>
        <label>Display name<input value={name} maxLength={200} autoComplete="off" onChange={e => setName(e.target.value)} /></label>
        <label>Bio<textarea rows={4} value={about} maxLength={5000} autoComplete="off" onChange={e => setAbout(e.target.value)} /></label>
        <small>These details appear on the public profile. Leave the bio empty to remove it.</small>
      </>;
      changes = <>
        <Difference label="Display name" current={record.name} proposed={displayName} />
        <Difference label="Bio" current={record.bio} proposed={bio} />
      </>;
      break;
    case 'change_type':
      if (type && type !== record.type) draft = { action, change: { type: action, accountType: type } };
      fields = <Select name="Account type" value={type ?? ''} set={value => setType(value as AccountType)}
        choices={{ Personal: 'Personal', Creator: 'Creator', Business: 'Business' }} />;
      changes = <Difference label="Account type" current={record.type} proposed={type} />;
      break;
    case 'change_handle': {
      const changed = handle !== record.handle?.toLowerCase();
      const invalid = handleRuleViolations(handle);
      if (changed && !invalid.length) draft = { action, change: { type: action, handle } };
      fields = <>
        <label>Username<input value={username} maxLength={30} autoComplete="off" autoCapitalize="none" spellCheck={false}
          onChange={event => setUsername(event.target.value)} /></label>
        {changed && invalid.length > 0 && <small role="alert">{invalid.includes('reserved') || invalid.includes('profanity')
          ? 'This username is unavailable.' : 'Start with a letter. Use 3–30 letters, digits or single hyphens between words.'}</small>}
      </>;
      changes = <>
        <Difference label="Public profile" current={'/' + record.handle} proposed={'/' + handle} />
        <p>Review the updated profile, list and guide links and QR codes after saving. The username cannot change again for 30 days.</p>
      </>;
      break;
    }
    case 'verify':
    case 'revoke_verification':
      draft = action === 'verify'
        ? { action, change: { type: 'verify' } } : { action, change: { type: 'revoke_verification' } };
      fields = <p>Internal verification is visible only to administrators. This change leaves the public profile and login unchanged.</p>;
      changes = <Difference label="Internal verification" current={record.verified ? 'Verified' : 'Unverified'}
        proposed={action === 'verify' ? 'Verified' : 'Unverified'} />;
  }

  return <DecisionReview basePath={basePath} target={target} subject={record.name + ' · @' + record.handle} title={titles[action]}
    draft={draft} changes={changes} apply={apply} close={close}>
    {fields}
  </DecisionReview>;
}
