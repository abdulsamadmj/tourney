import React from 'react';
import { LegalDocument, type LegalSection } from './LegalDocument';

/**
 * /privacy: loads signed out, linked from the footer and the landing page (AUTH_PLATFORM_PLAN.md 6, item 6).
 * Also the page Google's OAuth consent screen links to.
 */
const SECTIONS: LegalSection[] = [
  {
    title: 'Who runs this',
    body: [
      'Tourney is a free, open-source site for organising football tournaments and running live player auctions. This copy is run by its platform admin, not a company.',
      'If anything here is unclear, or you want something changed or removed, contact the platform admin (see "Contact" below).',
    ],
  },
  {
    title: 'What we collect',
    body: ['We keep only what the site needs to work:'],
    list: [
      'Your account: email address and name. Organisers sign in with Google, so we keep no password at all. Captains sign in with a private invite link instead.',
      'From Google, only the basics it shares with us: your name, email address and profile picture, plus your Google account ID so we can recognise you next time. We ask for nothing else, and we cannot see your Google password, mail, contacts or files.',
      'Tournament data that organisers enter: tournament and team names, players, auction bids, fixtures and results.',
      'Photos that organisers upload, such as player photos, team crests and tournament images.',
      'Basic technical details of your session, such as the browser and IP address it signed in from, kept so an admin can spot misuse.',
    ],
  },
  {
    title: 'Cookies',
    body: [
      'We use session cookies only. They keep you signed in and protect sign-in against forgery, and they expire with your session.',
      'There are no advertising cookies, no analytics and no tracking.',
    ],
  },
  {
    title: 'Where your data lives',
    body: [
      'Data is stored on Cloudflare: account and tournament records in Cloudflare D1, and uploaded photos in Cloudflare R2.',
      'If an organiser connects their own storage bucket, that tournament’s photos are kept in the organiser’s bucket instead, under their control and their provider’s terms.',
      'We do not sell your data, share it for advertising or hand it to anyone else, except where the law requires it.',
    ],
  },
  {
    title: 'Who can see what',
    body: [
      'Public tournament pages show what the organiser chose to publish, such as teams, players, fixtures and results. Private tournaments are visible only to their organisers and captains.',
      'Your email address and Google details are never shown publicly. Platform admins can see account details so they can run the site and help you.',
    ],
  },
  {
    title: 'Google user data',
    body: [
      'Our use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.',
      'Google account data is used only to create your account and sign you in. It is never sold, never used for advertising, and never used to train AI models. We do not share it with anyone, and no person reads it except a platform admin doing support or abuse handling.',
      'You can disconnect Google at any time from your Google Account permissions page, or ask the platform admin to remove your account.',
    ],
  },
  {
    title: 'Keeping and deleting data',
    body: [
      'We keep your data for as long as your account or tournament exists. You can ask a platform admin to delete your account and the personal data tied to it, and we will do so.',
      'Tournament owners can delete their tournament, which removes its teams, players, fixtures and photos. An account that owns tournaments is deleted after those tournaments are transferred or deleted.',
      'Backups and logs held by Cloudflare may take a little while to age out.',
    ],
  },
  {
    title: 'Your choices',
    body: [
      'You can ask what we hold about you, ask us to correct it, or ask us to delete it. Contact the platform admin and we will reply as soon as we can.',
    ],
  },
  {
    title: 'Changes',
    body: ['If this page changes in a way that matters, the "Last updated" date above changes with it.'],
  },
  {
    title: 'Contact',
    body: [
      'Tourney is open source. To ask a question or make a request (for example, to delete your account or data), open an issue on the project’s GitHub repository: https://github.com/abdulsamadmj/tinkerspaceFootball/issues. Please don’t post personal details in a public issue; just say you’d like to be contacted privately.',
    ],
  },
];

export const PrivacyPage: React.FC = () => (
  <LegalDocument
    testId="privacy-page"
    eyebrow="Tourney · legal"
    title="Privacy policy"
    updated="4 December 2026"
    intro="Plain version: we store what you give us so the site works, we use session cookies only, and we never sell your data or use it for ads."
    sections={SECTIONS}
    other={{ to: '/terms', label: 'terms of use' }}
  />
);

export default PrivacyPage;
