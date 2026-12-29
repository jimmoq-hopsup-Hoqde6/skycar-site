"use client";
/* eslint-disable @next/next/no-img-element -- Local blob previews are never sent to the image optimizer. */
import { useEffect, useRef, useState } from 'react';

function SendingPhoto({file,label,onShown,onFailed}: {file: File; label: string; onShown: () => void; onFailed: () => void}) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file), element = image.current;
    if (element) element.src = url;
    return () => { if (element) element.removeAttribute('src'); URL.revokeObjectURL(url); };
  },[file]);
  return <img ref={image} alt={label} onLoad={onShown} onError={onFailed}/>;
}
/** The photos exactly as they will be sent, on the last step before sending. */
export function SendingPhotos({files,ready,onShown}: {files: File[]; ready: boolean; onShown: (file: File) => void}) {
  const [failed,setFailed] = useState<File | null>(null);
  const place = failed ? files.indexOf(failed) + 1 : 0;
  return <div className="sending-photos"><div>{files.map((file,index) => <SendingPhoto key={index} file={file} label={`Photo ${index+1} of ${files.length}`} onShown={() => onShown(file)} onFailed={() => setFailed(file)}/>)}</div>
    <p role="status">{ready ? `✓ ${files.length === 1 ? 'Your photo is' : `${files.length} photos are`} ready to send` : place ? `Photo ${place} can’t be shown. Go back and replace it.` : 'Loading your photos…'}</p></div>;
}
