import {connection} from 'next/server';
import {warrantyOffered} from '@/domain/care/aftercare.mjs';
import {CustomerJourney} from '@/features/care/journey/customer';
import {AftercareTerms} from '@/features/legal/aftercare-terms';
export default async function Page({params}:{params:Promise<{id:string}>}){
 await connection();
 return <CustomerJourney id={(await params).id} warranty={warrantyOffered(process.env)} terms={{repair:<AftercareTerms/>,cleaning:<AftercareTerms repair={false}/>}}/>;
}
