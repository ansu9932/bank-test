import React from 'react';
import { Link } from 'react-router-dom';
import PageTransition from '../../components/public/PageTransition';
import LegalLayout, { LP } from '../../components/public/LegalLayout';

const SECTIONS = [
  {
    id: 'agreement',
    number: 1,
    title: 'Platform use',
    body: (
      <LP>
        Alister Bank is the platform name. ALI identifies the platform in the dashboard and account records.
        It cannot be used as a SWIFT/BIC, routing number, or payment instruction.
      </LP>
    ),
  },
  {
    id: 'eligibility',
    number: 2,
    title: 'Account access',
    body: (
      <LP>
        Use your own account and keep your sign-in details private. The dashboard shows the activity and balance
        recorded by the platform. Check your bank or payment provider’s records for confirmation of external payments.
      </LP>
    ),
  },
  {
    id: 'wire-transfers',
    number: 3,
    title: 'Loan and transfer previews',
    body: (
      <LP>
        The loan planner illustrates amounts, installments, and repayment schedules. Loan and international
        transfer previews do not send, receive, or withdraw funds. Use example information when completing a preview.
      </LP>
    ),
  },
  {
    id: 'contact',
    number: 4,
    title: 'Contact',
    body: (
      <LP>
        For help using the platform, open <Link to="/contact">Contact</Link>. For an account-specific issue,
        sign in and open Support.
      </LP>
    ),
  },
];

export default function TermsOfServicePage() {
  return (
    <PageTransition
      title="Terms of Service — Alister Bank"
      description="Information about using the Alister Bank platform, account records, and preview features."
    >
      <LegalLayout
        eyebrow="Legal"
        title="Terms of"
        highlight="Service"
        banner="These terms describe use of the Alister Bank platform."
        sections={SECTIONS}
      />
    </PageTransition>
  );
}
