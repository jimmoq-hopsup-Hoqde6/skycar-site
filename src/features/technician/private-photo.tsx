"use client";
/* eslint-disable @next/next/no-img-element -- Private images are fetched after access verification and use local object URLs. */
// One private photo of a job, fetched for this account only. Tap it to see it large.
import {useEffect,useRef,useState} from 'react';
import {markDetails,type JobPhotoCheck} from '@/domain/quoting/photo-scan';
import {Rings} from '@/features/quoting/rings';
import {money} from '@/features/care/journey/types';
import {LargePhoto} from './large-photo';

export const estimateRange=(low:number|null,high:number|null)=>low===null||high===null?'You price this part':low===high?money(low):`${money(low)} to ${money(high)}`;

// What similar repairs cost helps to price a request. Once the job is booked the price is fixed, so it's left out (D-060).
export function PhotoCheckNote({check,prices}:{check:JobPhotoCheck;prices:boolean}){
  return <figcaption><strong>AI photo check · {check.label}</strong><ol>{check.marks.map((mark,index)=><li key={index}>{markDetails(mark)}{prices&&mark.similar.low_cents!==null&&`. ${mark.similar.jobs} similar past repairs: ${estimateRange(mark.similar.low_cents,mark.similar.high_cents)} before GST`}</li>)}</ol></figcaption>;
}

export function PrivatePhoto({id,slot,account,set='request',check,plain=false,prices=false,revision=0,onSettled}:{plain?:boolean;prices?:boolean;revision?:number;onSettled?:(slot:number,shown:boolean)=>void;id:string;slot:number;account:string;set?:'request'|'arrival'|'completion';check?:JobPhotoCheck}){
  const element=useRef<HTMLImageElement>(null);const[failed,setFailed]=useState(false);const[attempt,setAttempt]=useState(0);const[ready,setReady]=useState(false);const[large,setLarge]=useState('');const settle=useRef(onSettled);useEffect(()=>{settle.current=onSettled;});
  const fail=()=>{setFailed(true);settle.current?.(slot,false);};const loaded=()=>{setReady(true);settle.current?.(slot,true);};
  useEffect(()=>{const controller=new AbortController();let url:string|undefined;const image=element.current;
    void fetch(`/api/v1/technician/jobs/${id}/${set==='request'?'photos':`${set}-photos`}/${slot}`,{cache:'no-store',credentials:'same-origin',signal:controller.signal}).then(async response=>{
      if(!response.ok||response.headers.get('X-Skycar-Account')!==account)throw new Error();
      const blob=await response.blob();if(controller.signal.aborted)return;url=URL.createObjectURL(blob);if(image)image.src=url;
    }).catch(()=>{if(!controller.signal.aborted){setFailed(true);settle.current?.(slot,false);}});
    return()=>{controller.abort();if(image)image.removeAttribute('src');if(url)URL.revokeObjectURL(url);};
  },[id,slot,account,set,attempt]);
  // A refresh asks again for a photo that didn't load, and leaves the others alone.
  const broken=useRef(false);useEffect(()=>{broken.current=failed;});
  useEffect(()=>{if(broken.current)queueMicrotask(()=>{setReady(false);setFailed(false);setAttempt(value=>value+1);});},[revision]);
  const name=`${{request:'Request',arrival:'Before',completion:'Completion'}[set]} photo ${slot}`;
  const open=ready&&<button type="button" aria-label={`Open ${name.toLowerCase()} large`} onClick={()=>setLarge(element.current?.src??'')}><span aria-hidden="true">Enlarge</span></button>;
  if(failed)return <figure><figcaption>This photo didn’t load.</figcaption><button type="button" onClick={()=>{setReady(false);setFailed(false);setAttempt(value=>value+1);}}>Try this photo again</button></figure>;
  return <figure><div className="photo-open">{check?<div className="ringed"><img ref={element} onLoad={loaded} onError={fail} alt={`${name} with the damage ringed`}/><Rings marks={check.marks} numbered/></div>:<img ref={element} onLoad={loaded} onError={fail} alt={name}/>}{open}</div>
    {check&&!plain&&<PhotoCheckNote check={check} prices={prices}/>}{large&&<LargePhoto src={large} label={name} check={check} onClose={()=>setLarge('')}/>}</figure>;
}
