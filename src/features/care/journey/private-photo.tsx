"use client";
/* eslint-disable @next/next/no-img-element -- Private images use local object URLs, never the public image optimizer. */
import {useEffect,useRef,useState} from 'react';
export function PrivateJourneyPhoto({id,slot,account,set='request',src,label}:{id:string;slot:number;account:string;set?:'request'|'arrival'|'completion';src?:string;label?:string}){
 const image=useRef<HTMLImageElement>(null);const[failed,setFailed]=useState(false);
 useEffect(()=>{const controller=new AbortController();let url:string|undefined;const element=image.current;
  void fetch(src??`/api/v1/care/journey/${id}/photos/${slot}${set==='request'?'':`?kind=${set}`}`,{cache:'no-store',credentials:'same-origin',signal:controller.signal}).then(async response=>{
   if(!response.ok||response.headers.get('X-Skycar-Account')!==account)throw new Error();const blob=await response.blob();if(controller.signal.aborted)return;url=URL.createObjectURL(blob);if(element)element.src=url;
  }).catch(()=>{if(!controller.signal.aborted)setFailed(true);});
  return()=>{controller.abort();if(element)element.removeAttribute('src');if(url)URL.revokeObjectURL(url);};
 },[id,slot,account,set,src]);
 return <figure>{failed?<figcaption>Photo unavailable. Refresh to retry.</figcaption>:<img ref={image} alt={label??`${{request:'Request',arrival:'Before',completion:'Completed work'}[set]} photo ${slot}`}/>}</figure>;
}
