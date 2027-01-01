import {warrantyOffered} from '@/domain/care/aftercare.mjs';
import {agreedRefundsOn} from '@/domain/care/cancel-together.mjs';
import {autoFinishOn} from '@/domain/care/finish-job.mjs';
import {connection} from 'next/server';
import {readSupportContact} from '@/domain/care/support-contact';
import {cleaningPlansOn} from '@/server/care/cleaning-plans';
import {CustomerJourney} from '@/features/care/journey/customer';
import {AftercareTerms} from '@/features/legal/aftercare-terms';
export default async function Page({params}:{params:Promise<{id:string}>}){
 await connection();
 return <CustomerJourney id={(await params).id} cleaningPlans={cleaningPlansOn()} warranty={warrantyOffered(process.env)} autoFinish={autoFinishOn(process.env)} agreedRefunds={agreedRefundsOn(process.env)} terms={{repair:<AftercareTerms/>,cleaning:<AftercareTerms repair={false}/>}} supportEmail={readSupportContact(process.env).email}/>;
}
