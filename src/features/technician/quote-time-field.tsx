"use client";
import {useState} from 'react';
import {quoteTimeOptions} from '@/domain/technician/commands.mjs';

export function QuoteTimeField({name,label}:{name:string;label:string}){
  const [entry,setEntry]=useState<{value:string;options:string[]}>({value:'',options:[]});
  const skipped=Boolean(entry.value)&&entry.options.length===0;
  const hint='This time is skipped when the clocks move forward. Choose a time before or after the change.';
  return <div>
    <label>{label}<input type="datetime-local" name={name} required
      aria-invalid={skipped||undefined} aria-describedby={skipped?`${name}-hint`:undefined}
      onChange={event=>{
        const {value}=event.currentTarget;
        const options=quoteTimeOptions(value);
        event.currentTarget.setCustomValidity(value&&options.length===0?hint:'');
        setEntry({value,options});
      }}/></label>
    {skipped&&<p id={`${name}-hint`} role="status">{hint}</p>}
    {entry.options.length>1&&<label>{label} occurrence
      <select key={entry.value} name={`${name}_occurrence`} required defaultValue="">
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
