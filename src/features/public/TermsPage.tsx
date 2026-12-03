import React from 'react';
import { LegalDocument, type LegalSection } from './LegalDocument';

/** /terms: loads signed out, linked from the footer and the landing page (AUTH_PLATFORM_PLAN.md 6, item 6). */
const SECTIONS: LegalSection[] = [
  {
    title: 'What this is',
    body: [
      'Tourney is a free platform, run as a hobby, for organising football tournaments and running live player auctions. By creating an account or using the site you agree to these terms. If you do not agree, please do not use it.',
    ],
  },
  {
    title: 'Your account',
    body: [
      'Organisers sign in with their own Google account: keep it secure. You are responsible for what happens under your account.',
      'Organisers can invite co-admins and captains. Whoever you invite can act within the role you give them.',
    ],
  },
  {
    title: 'Acceptable use',
    body: ['Use Tourney for running friendly tournaments. Please do not:'],
    list: [
      'upload or publish anything illegal, abusive, hateful or that infringes someone else’s rights;',
      'try to break, overload or get around the site or its limits, or access other people’s data;',
      'use it to harass people or to send spam.',
    ],
  },
  {
    title: 'Photos and content',
    body: [
      'You own what you upload. You give us permission to store and show it as part of your tournament.',
      'Organisers are responsible for the photos they upload, including having the right to use them and the consent of the people in them. Remove a photo on request from the person shown.',
    ],
  },
  {
    title: 'Your data',
    body: [
      'How we handle personal data is described in the privacy policy. If you connect your own storage bucket, you are responsible for that bucket, its cost and its settings.',
    ],
  },
  {
    title: 'Taking things down',
    body: [
      'Platform admins can disable a tournament or an account, remove content, or limit sign-ups to protect the site and its users, for example after a breach of these terms. A disabled tournament is hidden from the public, and its organisers and captains see a notice instead.',
      'You can stop using Tourney at any time, and owners can delete their tournaments.',
    ],
  },
  {
    title: 'No warranty',
    body: [
      'Tourney is provided "as is" and "as available". It is a free hobby project, so there is no promise that it will always be online, error free, or that your data will never be lost. Keep your own copy of anything important, and do not rely on the site for anything where a failure would cause serious harm.',
    ],
  },
  {
    title: 'Limit of liability',
    body: [
      'To the extent the law allows, the platform admin is not liable for any loss or damage from using, or being unable to use, Tourney, including lost data, a missed auction or a wrong result. Where liability cannot be excluded, it is limited to the amount you paid to use the site, which is nothing.',
      'Nothing here limits any right you have under the law that cannot be limited.',
    ],
  },
  {
    title: 'Changes',
    body: [
      'We may update these terms or change or end the site. Material changes will update the "Last updated" date above. Continuing to use Tourney after that means you accept the new terms.',
    ],
  },
  {
    title: 'Contact',
    body: [
      'Tourney is open source. For questions, removal requests or reports of misuse, open an issue on the project’s GitHub repository: https://github.com/abdulsamadmj/tinkerspaceFootball/issues. Please don’t post personal details in a public issue.',
    ],
  },
];

export const TermsPage: React.FC = () => (
  <LegalDocument
    testId="terms-page"
    eyebrow="Tourney · legal"
    title="Terms of use"
    updated="4 December 2026"
    intro="Plain version: it is free, it is run for fun, be decent, be responsible for the photos you upload, and there is no guarantee."
    sections={SECTIONS}
    other={{ to: '/privacy', label: 'privacy policy' }}
  />
);

export default TermsPage;
