"use client";
import {useState} from 'react';
import {quoteTimeOptions} from '@/domain/technician/commands.mjs';

// An instant as this device's wall time, as the input needs it.
function wallTime(instant?:string){
  if(!instant)return '';
  const at=new Date(instant);
  return new Date(at.getTime()-at.getTimezoneOffset()*60_000).toISOString().slice(0,16);
}

export function QuoteTimeField({name,label,initial}:{name:string;label:string;initial?:string}){
  const start=wallTime(initial);
  const [entry,setEntry]=useState<{value:string;options:string[];chosen?:string}>(()=>({value:start,options:start?quoteTimeOptions(start):[],chosen:initial&&new Date(initial).toISOString()}));
  const skipped=Boolean(entry.value)&&entry.options.length===0;
  const hint='This time is skipped when the clocks move forward. Choose a time before or after the change.';
  return <div>
    <label>{label}<input type="datetime-local" name={name} required defaultValue={start}
      aria-invalid={skipped||undefined} aria-describedby={skipped?`${name}-hint`:undefined}
      onChange={event=>{
        const {value}=event.currentTarget;
        const options=quoteTimeOptions(value);
        event.currentTarget.setCustomValidity(value&&options.length===0?hint:'');
        setEntry({value,options});
      }}/></label>
    {skipped&&<p id={`${name}-hint`} role="status">{hint}</p>}
    {entry.options.length>1&&<label>{label} occurrence
      <select key={entry.value} name={`${name}_occurrence`} required defaultValue={entry.chosen&&entry.options.includes(entry.chosen)?entry.chosen:''}>
        <option value="">Choose an occurrence</option>
        {entry.options.map((value,index)=>{
          const parts=new Intl.DateTimeFormat('en-AU',{timeZoneName:'longOffset'}).formatToParts(new Date(value));
          const offset=parts.find(part=>part.type==='timeZoneName')?.value;
          return <option key={value} value={value}>{index===0?'First':'Second'} occurrence ({offset})</option>;
        })}
      </select>
    </label>}
  </div>;
}
