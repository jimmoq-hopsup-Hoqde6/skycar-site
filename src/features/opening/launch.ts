// "off" when the person turned the sound off. Until 30 December 2026 this was kept as "skycar-sound". One stray tap then left
// the opening silent for good, with only a small cross to show it. So everyone starts with sound once more, and "Sound off" is written out.
export const SOUND_SETTING = "skycar-sound-2";
export const OPENING_SEEN = "skycar-opening";
// A touch before the app has loaded can't be answered by the app, and later is too late for a phone to allow sound. So this
// script starts the sound itself, and the light joins in where the sound is.
// Runs before the page is painted, so the opening is either there from the first moment or never flashes up.
// It shows once per visit: on the first page, and on the Garage when Skycar is opened from the phone's home screen.
// If the app's own scripts don't arrive (weak signal), nothing could answer a touch. So the opening takes itself away:
// at once when a script fails, 1.5 seconds after an unanswered touch, or after 8 seconds. `openingReady` says the app took over.
export const OPENING_SCRIPT = `(function(d){try{var s=!sessionStorage.getItem("${OPENING_SEEN}"),p=location.pathname,app=matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;d.dataset.opening=s&&!location.hash&&(p==="/"||(app&&p==="/garage"))?"on":"off";if(d.dataset.opening==="on"){var o=function(){if(!d.dataset.openingReady)d.dataset.opening="off"};setTimeout(o,8000);addEventListener("click",function(e){if(d.dataset.openingReady)return;setTimeout(o,1500);if(!e.target.closest(".opening-sound")&&localStorage.getItem("${SOUND_SETTING}")!=="off"&&!matchMedia("(prefers-reduced-motion: reduce)").matches){var a=window.skycarFirstSound=new Audio("/sounds/signature.mp3");a.play().catch(function(){window.skycarFirstSound=null})}},{once:true});addEventListener("error",function(e){if(e.target&&e.target.tagName==="SCRIPT")o()},true)}}catch(e){d.dataset.opening="off"}})(document.documentElement)`;
