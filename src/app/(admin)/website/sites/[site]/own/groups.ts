import { OWN_GROUP_IDS, type OwnDetails, type OwnGroup } from '@/lib/websites/own-details';

export const GROUP_WORDS: Record<OwnGroup, { title: string; short: string; hint: string }> = {
  contact: { title: 'Phone and email', short: 'phone and email', hint: 'The WhatsApp number is on the page before this one.' },
  visit: { title: 'Address and opening hours', short: 'address and hours', hint: 'Leave the address empty if customers of this website cannot visit you.' },
  story: { title: 'Your story', short: 'story', hint: 'The About page of this website.' },
  social: { title: 'Instagram, Facebook, TikTok and Google reviews', short: 'social pages', hint: 'Leave empty what this website does not have.' },
  words: { title: 'Ready-made messages, and how Google shows it', short: 'messages', hint: 'What a customer’s WhatsApp message says first, and the words people see on Google.' },
};

/** One line that says what is this website's own. */
export function ownWords(own: OwnDetails): string {
  const mine = OWN_GROUP_IDS.filter((g) => own[g]).map((g) => GROUP_WORDS[g].short);
  return mine.length ? `Its own: ${mine.join(', ')}` : 'The same as your shop. This website can also have its own.';
}
