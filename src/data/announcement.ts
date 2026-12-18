import type { Announcement } from '@utils/announcement';

// Configure one announcement for the next deployment, or leave undefined to hide it.
// Omit startsAt to show it immediately and endsAt to leave it visible until a later deployment.
// Scheduled timestamps must include a timezone, such as 2026-10-01T08:00:00-06:00.
//
// Example configuration:
// {
//   message: 'The site will be unavailable for maintenance on October 1.',
//   scope: 'all-pages', // Use 'home-page' to show only on the home page.
//   startsAt: '2026-10-01T08:00:00-06:00',
//   endsAt: '2026-10-01T12:00:00-06:00',
//   action: {
//     href: '/status/',
//     label: 'View status',
//   },
// }
// export const announcement: Announcement | undefined = {
//   message: 'Changes are coming to the SITLA Land Ownership layer!',
//   scope: 'all-pages',
//   action: {
//     href: 'https://example.com',
//     label: 'Learn more',
//   },
// };
export const announcement: Announcement | undefined = {
  message:
    'Scheduled maintenance of GPS Network on Tuesday, December 22 between 7:30 PM and 9:30 PM and Wednesday, January 6th between 6:00 a.m. and 9:00 a.m.',
  scope: 'all-pages',
  startsAt: '2026-12-17T13:00:00-07:00',
  endsAt: '2027-01-06T10:00:00-06:00',
  action: {
    href: 'blog/2026-12-17-gps-network-scheduled-maintenance/',
    label: 'View status',
  },
};
