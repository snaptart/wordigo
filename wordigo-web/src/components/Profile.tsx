import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PageHeader from './PageHeader';
import { updateProfile, changePassword, getCurrentUser, errorMessage } from '../services/api';
import { useStanding } from '../hooks/useRanks';
import { useAuth } from '../hooks/useAuth';

interface Status {
  kind: 'success' | 'error';
  text: string;
}

function formatDate(dateString?: string): string {
  if (!dateString) return 'unknown';
  return new Date(dateString).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

const Profile: React.FC = () => {
  const navigate = useNavigate();
  const { user, updateUser, logOut } = useAuth();
  const [isEditing, setIsEditing] = useState(false);
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [accountStatus, setAccountStatus] = useState<Status | null>(null);
  const [passwordStatus, setPasswordStatus] = useState<Status | null>(null);
  const [showPasswordChange, setShowPasswordChange] = useState(false);

  // The all-time points as they stand now (the copy kept at log-in may be old), and the rank they earn
  const [points, setPoints] = useState<number | undefined>(undefined);
  const standing = useStanding(points);

  useEffect(() => {
    let cancelled = false;
    getCurrentUser()
      .then(current => {
        if (!cancelled) setPoints(current.total_points_all_time ?? 0);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!user) {
    return null;
  }

  const handleSaveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setAccountStatus(null);
    setIsLoading(true);

    try {
      await updateProfile({ name, email });
      updateUser({ ...user, name, email });
      setAccountStatus({ kind: 'success', text: 'saved' });
      setIsEditing(false);
    } catch (error) {
      setAccountStatus({ kind: 'error', text: errorMessage(error, "Couldn't save your profile. Try again.") });
    } finally {
      setIsLoading(false);
    }
  };

  const cancelEditing = () => {
    setIsEditing(false);
    setName(user.name || '');
    setEmail(user.email);
    setAccountStatus(null);
  };

  const handleChangePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setPasswordStatus(null);

    if (!currentPassword || !newPassword || !confirmPassword) {
      setPasswordStatus({ kind: 'error', text: 'Fill in all three password fields.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordStatus({ kind: 'error', text: 'The two new passwords do not match.' });
      return;
    }
    if (newPassword.length < 8) {
      setPasswordStatus({ kind: 'error', text: 'A new password needs at least 8 characters.' });
      return;
    }

    setIsLoading(true);
    try {
      await changePassword({ currentPassword, newPassword });
      setPasswordStatus({ kind: 'success', text: 'password changed' });
      closePasswordChange();
    } catch (error) {
      setPasswordStatus({ kind: 'error', text: errorMessage(error, "Couldn't change your password. Try again.") });
    } finally {
      setIsLoading(false);
    }
  };

  const closePasswordChange = () => {
    setShowPasswordChange(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
  };

  const statusLine = (status: Status | null) =>
    status && (
      <p className={`page-status ${status.kind === 'error' ? 'is-error' : 'is-success'}`} role={status.kind === 'error' ? 'alert' : 'status'}>
        {status.text}
      </p>
    );

  return (
    <div className="page">
      <PageHeader title="pro·file" />

      <main className="page-main">
        <section className="entry" aria-labelledby="profile-account">
          <h2 className="entry-head" id="profile-account">
            <span className="entry-word">{user.username}</span>
            <span className="entry-pos">player</span>
          </h2>
          <span className="entry-meta">
            [MEMBER SINCE - {formatDate(user.createdAt)}{user.emailVerified ? '; EMAIL - verified' : ''}]
          </span>
          <span className="entry-def">: the name you play under. It cannot be changed.</span>
          {standing && points !== undefined && (
            <span className="entry-note">
              Rank: <strong>{standing.rank.name}</strong> ({standing.rank.gloss}), with {points.toLocaleString('en-US')} points in all.
              {standing.next && <> {standing.next.pointsToGo.toLocaleString('en-US')} more for <strong>{standing.next.rank.name}</strong>.</>}
            </span>
          )}

          <form onSubmit={handleSaveProfile}>
            <label className="field">
              <span className="field-label">display name</span>
              <input
                type="text"
                className="text-field"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!isEditing || isLoading}
                placeholder="how you would like to be called"
                autoComplete="name"
              />
            </label>

            <label className="field">
              <span className="field-label">email</span>
              <input
                type="email"
                className="text-field"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={!isEditing || isLoading}
                autoComplete="email"
              />
            </label>

            <div className="button-row">
              {!isEditing ? (
                <button type="button" className="text-button is-primary" onClick={() => { setIsEditing(true); setAccountStatus(null); }}>
                  edit
                </button>
              ) : (
                <>
                  <button type="submit" className="text-button is-primary" disabled={isLoading}>
                    {isLoading ? 'saving…' : 'save'}
                  </button>
                  <button type="button" className="text-button" onClick={cancelEditing} disabled={isLoading}>
                    cancel
                  </button>
                </>
              )}
            </div>
            {statusLine(accountStatus)}
          </form>
        </section>

        <section className="entry" aria-labelledby="profile-password">
          <h2 className="entry-head" id="profile-password">
            <span className="entry-word">pass·word</span>
            <span className="entry-ipa">/ˈpæsˌwɝd/</span>
            <span className="entry-pos">noun</span>
          </h2>
          <span className="entry-def">: a secret word that proves you are you</span>

          {!showPasswordChange ? (
            <div className="button-row">
              <button className="text-button" onClick={() => { setShowPasswordChange(true); setPasswordStatus(null); }}>
                change password
              </button>
            </div>
          ) : (
            <form onSubmit={handleChangePassword}>
              <label className="field">
                <span className="field-label">current password</span>
                <input
                  type="password"
                  className="text-field"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  disabled={isLoading}
                  autoComplete="current-password"
                />
              </label>

              <label className="field">
                <span className="field-label">new password (at least 8 characters)</span>
                <input
                  type="password"
                  className="text-field"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  disabled={isLoading}
                  autoComplete="new-password"
                />
              </label>

              <label className="field">
                <span className="field-label">new password, again</span>
                <input
                  type="password"
                  className="text-field"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={isLoading}
                  autoComplete="new-password"
                />
              </label>

              <div className="button-row">
                <button type="submit" className="text-button is-primary" disabled={isLoading}>
                  {isLoading ? 'changing…' : 'change password'}
                </button>
                <button type="button" className="text-button" onClick={closePasswordChange} disabled={isLoading}>
                  cancel
                </button>
              </div>
            </form>
          )}
          {statusLine(passwordStatus)}
        </section>

        <section className="entry">
          <div className="button-row">
            <button
              className="text-button is-danger"
              onClick={() => {
                logOut();
                navigate('/');
              }}
            >
              log out
            </button>
          </div>
        </section>
      </main>
    </div>
  );
};

export default Profile;
