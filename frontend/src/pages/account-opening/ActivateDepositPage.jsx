import React from 'react';
import { Link } from 'react-router-dom';

export default function ActivateDepositPage() {
  return (
    <main className="min-h-screen bg-dark-900 grid place-items-center p-6">
      <section className="glass-card max-w-md w-full p-6 space-y-4">
        <h1 className="text-xl font-semibold text-white">This deposit link has expired</h1>
        <p className="text-sm text-dark-300">Use the latest account setup email to set up your dashboard. Contact support for a current payment link.</p>
        <Link to="/login" className="btn-primary inline-flex">Go to sign in</Link>
      </section>
    </main>
  );
}
