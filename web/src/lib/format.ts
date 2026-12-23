import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { Diet, OrderStatus } from '../../../shared/types.ts';

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));
export const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
export const dateTime = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export const DIET_LABEL: Record<Diet, string> = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-vegetarian' };
export const DIET_HINT: Record<Diet, string> = { veg: 'No meat, fish or egg', jain: 'Jain-friendly vegetarian dishes only', eggetarian: 'Vegetarian, and egg is fine', nonveg: 'Everything is on the table' };
export const allergenLabel = (a: string) => ({ tree_nut: 'Tree nuts', gluten: 'Gluten', dairy: 'Dairy', egg: 'Egg', peanut: 'Peanut', shellfish: 'Shellfish', soy: 'Soy' })[a] ?? a;
export const STATUS_LABEL: Record<OrderStatus, string> = { PLACED: 'Order placed', ACCEPTED: 'Accepted', PREPARING: 'Being prepared', OUT_FOR_DELIVERY: 'On the way', DELIVERED: 'Delivered', CANCELLED: 'Cancelled' };
export const isActive = (s: OrderStatus) => s !== 'DELIVERED' && s !== 'CANCELLED';
