import React from 'react';
import { Link } from 'react-router-dom';
import PageTransition from '../../components/public/PageTransition';
import LegalLayout, { LP, LList } from '../../components/public/LegalLayout';

const SECTIONS = [
  {
    id: 'scope',
    number: 1,
    title: 'Scope',
    body: <LP>This notice describes data handled by the Alister Bank website and app.</LP>,
  },
  {
    id: 'info-we-collect',
    number: 2,
    title: 'Information handled',
    body: (
      <LList items={[
        'Account access and onboarding can ask for your name, contact details, country, address, and identity information or documents.',
        'The platform records account activity, payments, and communications related to your account.',
        'The website and app use session and device information for sign-in and account security.',
      ]} />
    ),
  },
  {
    id: 'how-we-use',
    number: 3,
    title: 'How the platform uses it',
    body: (
      <LP>
        The platform uses this information to operate account access, review submitted information, maintain
        transaction history, send notices, and respond to support requests. Third-party services may process
        payments and deliver account communications.
      </LP>
    ),
  },
  {
    id: 'contact-complaints',
    number: 4,
    title: 'Privacy requests',
    body: (
      <LP>
        For questions about your information or to request a correction or deletion, contact{' '}
        <a href="mailto:privacy@alisterbank.com">privacy@alisterbank.com</a> or use{' '}
        <Link to="/dashboard/support">account support</Link>.
      </LP>
    ),
  },
];

export default function PrivacyPolicyPage() {
  return (
    <PageTransition
      title="Privacy Policy — Alister Bank"
      description="How the Alister Bank platform handles account and application information."
    >
      <LegalLayout
        eyebrow="Legal"
        title="Privacy"
        highlight="Policy"
        banner="Website and app privacy notice"
        sections={SECTIONS}
      />
    </PageTransition>
  );
}
