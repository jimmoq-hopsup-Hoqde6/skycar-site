export const OPENING_SEEN = "skycar-opening";
// Runs before the page is painted, so the opening is either there from the first moment or never flashes up.
// It shows once per visit: on the first page, and on the Garage when Skycar is opened from the phone's home screen.
export const OPENING_SCRIPT = `(function(d){try{var s=!sessionStorage.getItem("${OPENING_SEEN}"),p=location.pathname,app=matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;d.dataset.opening=s&&!location.hash&&(p==="/"||(app&&p==="/garage"))?"on":"off"}catch(e){d.dataset.opening="off"}})(document.documentElement)`;
