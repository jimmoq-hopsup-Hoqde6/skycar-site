import {connection} from 'next/server';
import {readSupportContact} from '@/domain/care/support-contact';
import {CustomerJourney} from '@/features/care/journey/customer';
export default async function Page({params}:{params:Promise<{id:string}>}){await connection();return <CustomerJourney id={(await params).id} supportEmail={readSupportContact(process.env).email}/>;}
