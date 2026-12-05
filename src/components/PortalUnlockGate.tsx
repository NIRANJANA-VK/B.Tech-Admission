import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { KeyRound, Lock, ShieldCheck, Unlock } from 'lucide-react';
import { ALL_PORTALS, PortalCredential, PortalId } from '../types/admission';
import { TiltCard3D } from './Motion3D';

interface PortalUnlockGateProps {
  portalId: PortalId;
  credential: PortalCredential;
  collegeName: string;
  hasInstitutions?: boolean;
  onUnlockSuccess: (
    portalId: PortalId,
    username: string,
    password: string
  ) => Promise<void> | void;
  onUnlockAllForDemo: () => Promise<void> | void;
}

export const PortalUnlockGate: React.FC<PortalUnlockGateProps> = ({
  portalId,
  credential,
  collegeName,
  hasInstitutions = true,
  onUnlockSuccess,
  onUnlockAllForDemo,
}) => {
  const [username, setUsername] = useState(credential.username);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Keep username synced when user switches between EC, EEE, MECH, CE, CSE, CSDS, CSBS, ADMISSION, DASHBOARD
  useEffect(() => {
    setUsername(credential.username);
    setPassword('');
    setError('');
  }, [portalId, credential.username]);

  const portalMeta = ALL_PORTALS.find((p) => p.id === portalId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!hasInstitutions) {
      setError(
        'No institutions exist in Supabase yet. Click "Switch Institution" in the top right and use the Setup Wizard to create your first college.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      await onUnlockSuccess(portalId, username.trim(), password);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Authentication failed. Check your portal username and password.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOneClickDemo = async () => {
    setError('');
    if (!hasInstitutions) {
      setError(
        'No institutions exist in Supabase yet. Click "Switch Institution" in the top right and use the Setup Wizard to create your first college.'
      );
      return;
    }
    setUsername(credential.username);
    setPassword('Admin@2026');
    setIsSubmitting(true);
    try {
      await onUnlockSuccess(portalId, credential.username, 'Admin@2026');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Default demo login failed. Enter the current password for this portal.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUnlockAll = async () => {
    setError('');
    if (!hasInstitutions) {
      setError(
        'No institutions exist in Supabase yet. Click "Switch Institution" in the top right and use the Setup Wizard to create your first college.'
      );
      return;
    }
    setIsSubmitting(true);
    try {
      await onUnlockAllForDemo();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not unlock institution portals with default Super Admin credentials.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="mx-auto my-8 max-w-lg">
      <TiltCard3D
        maxTilt={5}
        lift={4}
        className="card-3d-surface rounded-xl border border-slate-200/90 bg-white/95 p-6 backdrop-blur-sm"
      >
        <div className="mb-4 flex items-center gap-3.5 border-b border-slate-200 pb-4">
          <div className="animate-float-3d flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-blue-200/80 bg-gradient-to-br from-blue-50 to-indigo-100 text-[#1E3A8A] shadow-[0_6px_14px_-4px_rgba(30,58,138,0.28)]">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              {portalId} Admin Portal Login Required
            </h2>
            <p className="text-xs text-slate-500">
              {portalMeta?.roleDescription} · {collegeName}
            </p>
          </div>
        </div>

        <div className="mb-4 rounded-md border border-blue-200 bg-blue-50/50 px-3.5 py-2.5 text-xs text-slate-700">
          Only the authenticated <strong className="font-mono text-[#1E3A8A]">{portalId}</strong>{' '}
          Admin can enter or modify academic data (WhatsApp No, Board, Physics, Chemistry, Maths, Plus
          Two %, KEAM Score, KEAM Rank, and Remarks) in this portal.
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <motion.div
              key={error}
              initial={{ x: -6, opacity: 0 }}
              animate={{ x: [0, -6, 6, -4, 4, 0], opacity: 1 }}
              transition={{ duration: 0.35 }}
              className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700"
            >
              {error}
            </motion.div>
          )}

          <div>
            <label
              htmlFor="portal-unlock-username"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              {portalId} Admin Username *
            </label>
            <input
              id="portal-unlock-username"
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 transition-shadow focus:border-[#1E3A8A] focus:ring-2 focus:ring-blue-500/15 focus:outline-hidden"
            />
          </div>

          <div>
            <label
              htmlFor="portal-unlock-password"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              {portalId} Admin Password *
            </label>
            <input
              id="portal-unlock-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password (default: Admin@2026)"
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 transition-shadow focus:border-[#1E3A8A] focus:ring-2 focus:ring-blue-500/15 focus:outline-hidden"
            />
          </div>

          <motion.button
            type="submit"
            disabled={isSubmitting}
            whileHover={{ y: -1.5 }}
            whileTap={{ y: 1, scale: 0.99 }}
            className="btn-3d flex w-full items-center justify-center gap-2 rounded-md bg-[#1E3A8A] px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-900 disabled:opacity-60"
          >
            <Unlock className="h-4 w-4" />
            {isSubmitting ? `Signing in to ${portalId}...` : `Login to ${portalId} Admin Portal`}
          </motion.button>
        </form>

        <div className="mt-5 border-t border-slate-200 pt-4">
          <div className="mb-2.5 flex items-center justify-between text-xs text-slate-500">
            <span className="flex items-center gap-1">
              <KeyRound className="h-3.5 w-3.5 text-slate-400" />
              Default Credentials for {portalId}:
            </span>
            <span className="font-mono font-semibold text-slate-800">
              {credential.username} / Admin@2026
            </span>
          </div>
          <div className="flex gap-2">
            <motion.button
              type="button"
              disabled={isSubmitting}
              whileHover={{ y: -1.5 }}
              whileTap={{ scale: 0.985 }}
              onClick={handleOneClickDemo}
              className="flex-1 rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 shadow-[0_2px_0_0_rgba(203,213,225,0.7)] hover:bg-slate-100 disabled:opacity-60"
            >
              One-Click Login as {credential.username}
            </motion.button>
            <motion.button
              type="button"
              disabled={isSubmitting}
              whileHover={{ y: -1.5 }}
              whileTap={{ scale: 0.985 }}
              onClick={handleUnlockAll}
              className="flex items-center justify-center gap-1.5 rounded-md border border-blue-200 bg-blue-50/80 px-3 py-2 text-xs font-medium text-[#1E3A8A] shadow-[0_2px_0_0_rgba(191,219,254,0.85)] hover:bg-blue-100/80 disabled:opacity-60"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Unlock All 9 Portals
            </motion.button>
          </div>
        </div>
      </TiltCard3D>
    </div>
  );
};
