import { money } from '@/features/care/journey/types';

export const wholeDollars = (cents: number) => money(cents).replace(/\.00$/, '');
