// Vehicle types on the quote screen: pictures, tappable panel shapes and wording.
// The SUV shapes live in panels.ts. The sedan, hatch and ute come from Marcel's live demo at skycar.au; the van
// pictures were drawn for Skycar and show no real make. All use the same panel keys, so the estimate does not depend
// on which picture the customer taps.
// Side shapes are stored once, for the right side; the left view mirrors them.

import { shapesFor, type Shape, type View } from "./panels.ts";

export const VEHICLES = ["sedan", "hatch", "suv", "ute", "van"] as const;
export type Vehicle = (typeof VEHICLES)[number];
export const VEHICLE_NAMES: Record<Vehicle, string> = { sedan: "Sedan", hatch: "Hatchback", suv: "SUV", ute: "Ute", van: "Van" };

type Paths = readonly (readonly [key: string, path: string])[];
type Body = Readonly<{ side: Paths; front: Paths; rear: Paths }>;

const BODIES: Record<Exclude<Vehicle, "suv">, Body> = {
  sedan: {
    side: [
      ["boot", "M296 148L393 134L422 131L389 172L298 173Z"],
      ["SIDE-quarter", "M298 175L397 157L556 151L605 228Q481 180 438 255L282 248L302 206L352 203L386 174Z"],
      ["SIDE-rear-door", "M556 152L805 159Q829 217 815 336L676 334Q652 330 629 283L558 174Z"],
      ["SIDE-front-door", "M806 159L1075 169Q1112 204 1082 340L816 336Q828 212 806 159Z"],
      ["SIDE-guard", "M1075 168L1308 191L1287 206L1326 238L1288 251Q1197 167 1111 296L1110 340H1082Q1110 210 1075 168Z"],
      ["bonnet", "M1078 156Q1318 157 1385 219L1300 202L1091 191Z"],
      ["front-SIDE-bumper", "M1290 250L1323 237L1387 245L1394 343L1305 357Z"],
      ["rear-SIDE-bumper", "M281 249L450 251L431 348L301 332L281 311Z"],
      ["SIDE-sill", "M626 336L1110 341V357H626Z"],
      ["SIDE-mirror", "M985 154Q988 120 1031 140L1046 178L1023 182L1019 164Z"],
      ["SIDE-rear-handle", "M 575 181 a 34 14 0 1 0 68 0 a 34 14 0 1 0 -68 0 Z"],
      ["SIDE-front-handle", "M 825 191 a 33 14 0 1 0 66 0 a 33 14 0 1 0 -66 0 Z"],
      ["SIDE-a-pillar", "M921 64L948 69L1108 158H1074Z"],
      ["SIDE-b-pillar", "M773 64L805 64L825 158L791 158Z"],
      ["SIDE-c-pillar", "M400 133L563 69L604 74L497 123L531 154L393 155Z"],
      ["SIDE-front-rim", "M 1143 321 a 65 65 0 1 0 130 0 a 65 65 0 1 0 -130 0 Z"],
      ["SIDE-front-arch", "M1105 319a103 109 0 0 1 206 0h-13a90 94 0 0 0 -180 0Z"],
      ["SIDE-rear-rim", "M 465 321 a 65 65 0 1 0 130 0 a 65 65 0 1 0 -130 0 Z"],
      ["SIDE-rear-arch", "M427 319a103 109 0 0 1 206 0h-13a90 94 0 0 0 -180 0Z"],
    ],
    front: [
      ["front-whole", "M193 703L662 703L655 826L201 826Z"],
      ["front-right-bumper", "M193 699L297 712L286 826H201Z"],
      ["front-left-bumper", "M662 699L562 712L584 826H655Z"],
      ["bonnet", "M225 639L247 608H612L636 662L544 681H317L230 662Z"],
      ["roof", "M288 522Q427 477 567 522Z"],
      ["right-mirror", "M 177 600 a 29 19 0 1 0 58 0 a 29 19 0 1 0 -58 0 Z"],
      ["left-mirror", "M 626 600 a 29 19 0 1 0 58 0 a 29 19 0 1 0 -58 0 Z"],
    ],
    rear: [
      ["rear-whole", "M1021 680L1102 668L1120 706H1387L1404 668L1480 680L1474 809H1028Z"],
      ["rear-left-bumper", "M1021 680L1102 668L1134 710L1120 810H1027Z"],
      ["rear-right-bumper", "M1480 680L1404 668L1366 710L1381 810H1474Z"],
      ["boot", "M1084 594H1417L1395 694L1375 706H1122L1101 690Z"],
      ["roof", "M1106 520Q1251 478 1394 520Z"],
      ["left-mirror", "M 1018 600 a 29 19 0 1 0 58 0 a 29 19 0 1 0 -58 0 Z"],
      ["right-mirror", "M 1425 600 a 29 19 0 1 0 58 0 a 29 19 0 1 0 -58 0 Z"],
    ],
  },
  hatch: {
    side: [
      ["SIDE-quarter", "M117 235L259 227Q243 315 308 360L335 406Q252 314 156 379L104 346Z"],
      ["SIDE-guard", "M889 256L1087 289L1123 346L1077 390Q957 320 910 471L882 477Q910 326 889 256Z"],
      ["SIDE-front-door", "M556 244L887 261Q912 315 887 471Q883 490 862 490L566 488Q573 367 556 244Z"],
      ["SIDE-rear-door", "M257 232L556 244Q572 305 566 487H415Q378 488 369 455Q350 387 291 349Q250 321 257 232Z"],
      ["SIDE-sill", "M350 490H905V519H350Z"],
      ["rear-SIDE-bumper", "M76 369L132 322L171 380Q122 434 126 503L75 490Z"],
      ["front-SIDE-bumper", "M1120 348L1187 380L1192 504L1132 517Q1130 428 1087 378Z"],
      ["SIDE-a-pillar", "M641 96Q746 92 925 253L882 253Q743 119 641 110Z"],
      ["SIDE-b-pillar", "M517 102H561L587 241H523Z"],
      ["SIDE-c-pillar", "M158 230L257 112L341 109Q280 127 256 230Z"],
      ["SIDE-rear-rim", "M 161 474 a 77 77 0 1 0 154 0 a 77 77 0 1 0 -154 0 Z"],
      ["SIDE-rear-arch", "M107 474a131 139 0 0 1 262 0h-18a113 121 0 0 0 -226 0Z"],
      ["SIDE-rear-flare", "M124 474a114 122 0 0 1 228 0h-10a104 112 0 0 0 -208 0Z"],
      ["SIDE-front-rim", "M 941 474 a 77 77 0 1 0 154 0 a 77 77 0 1 0 -154 0 Z"],
      ["SIDE-front-arch", "M887 474a131 139 0 0 1 262 0h-18a113 121 0 0 0 -226 0Z"],
      ["SIDE-front-flare", "M904 474a114 122 0 0 1 228 0h-10a104 112 0 0 0 -208 0Z"],
      ["SIDE-front-door-flare", "M569 467H885L873 490H566Z"],
      ["SIDE-rear-door-flare", "M363 448L400 468H567V488H401Z"],
      ["SIDE-front-handle", "M 575 288 a 49 20 0 1 0 98 0 a 49 20 0 1 0 -98 0 Z"],
      ["SIDE-rear-handle", "M 277 279 a 48 19 0 1 0 96 0 a 48 19 0 1 0 -96 0 Z"],
      ["SIDE-mirror", "M781 246Q779 178 849 220L845 257L785 255Z"],
      ["bonnet", "M918 248Q1011 236 1111 283L1090 291L952 262Z"],
    ],
    front: [
      ["front-whole", "M84 944L188 924H465L568 951L551 1100H94Z"],
      ["front-right-bumper", "M84 944L183 965L191 1101H95Z"],
      ["front-left-bumper", "M568 951L468 965L459 1101H551Z"],
      ["bonnet", "M128 850Q315 845 523 850L521 891Q483 884 461 923H187Q170 886 128 890Z"],
      ["roof", "M172 718Q304 685 480 713V728H172Z"],
      ["right-a-pillar", "M108 852L162 724L186 718L127 856Z"],
      ["left-a-pillar", "M465 716L489 723L541 851L522 855Z"],
      ["right-mirror", "M 52 836 a 32 23 0 1 0 64 0 a 32 23 0 1 0 -64 0 Z"],
      ["left-mirror", "M 534 836 a 32 23 0 1 0 64 0 a 32 23 0 1 0 -64 0 Z"],
    ],
    rear: [
      ["rear-whole", "M705 930Q930 988 1181 928L1188 1078L1156 1091H735L694 1055Z"],
      ["rear-left-bumper", "M705 930L806 958L817 1091L712 1078Z"],
      ["rear-right-bumper", "M1181 928L1082 960L1068 1090L1182 1077Z"],
      ["boot", "M756 835Q956 857 1128 836L1105 933Q1102 960 1070 961H812Q782 961 782 930Z"],
      ["left-c-pillar", "M726 842L789 715L805 720L753 842Z"],
      ["right-c-pillar", "M1088 716L1108 718L1159 842H1136Z"],
      ["left-mirror", "M 695 833 a 22 21 0 1 0 44 0 a 22 21 0 1 0 -44 0 Z"],
      ["right-mirror", "M 1143 833 a 22 21 0 1 0 44 0 a 22 21 0 1 0 -44 0 Z"],
    ],
  },
  ute: {
    side: [
      ["SIDE-quarter", "M44 214H397L416 418H382Q376 283 279 282Q157 285 158 410L47 400Z"],
      ["SIDE-guard", "M894 223L1162 254L1197 341L1147 355Q1114 246 986 288Q914 300 911 413L881 413Q906 328 894 223Z"],
      ["SIDE-front-door", "M644 225L890 231Q918 257 890 397Q888 414 876 414H640Q649 300 644 225Z"],
      ["SIDE-rear-door", "M427 218L644 224Q650 322 640 413H467Q447 412 442 392Q429 340 427 218Z"],
      ["SIDE-sill", "M412 419H901V455H418Z"],
      ["rear-SIDE-bumper", "M29 363H64L73 413H42Z"],
      ["front-SIDE-bumper", "M1148 321L1227 342L1221 421L1164 429Z"],
      ["SIDE-a-pillar", "M669 107Q748 104 783 134L899 222L883 229L750 136Z"],
      ["SIDE-b-pillar", "M615 105H664L671 223H616Z"],
      ["SIDE-c-pillar", "M405 211L415 117L471 105L448 211Z"],
      ["SIDE-rear-rim", "M 204 442 a 76 76 0 1 0 152 0 a 76 76 0 1 0 -152 0 Z"],
      ["SIDE-rear-arch", "M136 442a144 178 0 0 1 288 0h-16a128 162 0 0 0 -256 0Z"],
      ["SIDE-rear-flare", "M150 442a130 162 0 0 1 260 0h-26a104 136 0 0 0 -208 0Z"],
      ["SIDE-front-rim", "M 961 442 a 76 76 0 1 0 152 0 a 76 76 0 1 0 -152 0 Z"],
      ["SIDE-front-arch", "M893 442a144 178 0 0 1 288 0h-16a128 162 0 0 0 -256 0Z"],
      ["SIDE-front-flare", "M907 442a130 162 0 0 1 260 0h-26a104 136 0 0 0 -208 0Z"],
      ["SIDE-front-door-flare", "M646 392H890L883 412H642Z"],
      ["SIDE-rear-door-flare", "M442 391H641L639 412H463Z"],
      ["SIDE-front-handle", "M 656 256 a 39 18 0 1 0 78 0 a 39 18 0 1 0 -78 0 Z"],
      ["SIDE-rear-handle", "M 444 255 a 38 17 0 1 0 76 0 a 38 17 0 1 0 -76 0 Z"],
      ["SIDE-mirror", "M822 183Q872 177 879 225L824 228Z"],
      ["bonnet", "M915 201Q1118 209 1194 237L1204 257L961 236Z"],
    ],
    front: [
      ["front-whole", "M74 951H562L560 1061L469 1076H151L74 1055Z"],
      ["front-right-bumper", "M74 951L170 976L149 1072L74 1055Z"],
      ["front-left-bumper", "M562 951L470 974L489 1072L558 1058Z"],
      ["bonnet", "M112 817Q315 803 519 817L541 875H96Z"],
      ["roof", "M169 699Q310 681 464 699V713H168Z"],
      ["right-a-pillar", "M103 817L166 699L182 704L126 819Z"],
      ["left-a-pillar", "M450 701L470 700L532 815L507 820Z"],
      ["right-mirror", "M 47 804 a 32 23 0 1 0 64 0 a 32 23 0 1 0 -64 0 Z"],
      ["left-mirror", "M 524 804 a 32 23 0 1 0 64 0 a 32 23 0 1 0 -64 0 Z"],
    ],
    rear: [
      ["rear-whole", "M682 987H1192L1182 1044L1117 1058H747L691 1044Z"],
      ["rear-left-bumper", "M682 988H836L854 1056L693 1044Z"],
      ["rear-right-bumper", "M1192 988H1038L1022 1056L1182 1044Z"],
      ["boot", "M732 815H1140V978H732Z"],
      ["left-c-pillar", "M737 809L783 699L803 701L754 810Z"],
      ["right-c-pillar", "M1073 699H1094L1140 809L1120 810Z"],
      ["left-mirror", "M 694 802 a 24 18 0 1 0 48 0 a 24 18 0 1 0 -48 0 Z"],
      ["right-mirror", "M 1130 802 a 24 18 0 1 0 48 0 a 24 18 0 1 0 -48 0 Z"],
    ],
  },
  van: {
    side: [
      ["SIDE-quarter", "M80 158H504V558H394Q388 442 282 442Q190 442 178 520H52L54 330Z"],
      ["SIDE-rear-door", "M508 165H770V558H508Z"],
      ["SIDE-front-door", "M774 350H1009L1006 420Q996 456 966 474Q946 494 942 530L940 558H774Z"],
      ["SIDE-guard", "M1012 355L1080 353Q1120 362 1142 378L1140 410Q1150 446 1184 458L1150 478Q1112 442 1057 442Q1002 442 972 474Q1006 454 1010 420Z"],
      ["bonnet", "M1066 336Q1160 354 1204 396L1186 394Q1140 366 1080 352L1064 350Z"],
      ["front-SIDE-bumper", "M1152 480L1212 463L1231 474V570L1220 584H1147Q1162 530 1152 480Z"],
      ["rear-SIDE-bumper", "M32 520L182 524L176 584H40L32 570Z"],
      ["SIDE-sill", "M378 560H942V586H378Z"],
      ["SIDE-a-pillar", "M898 180L914 176L976 242Q1008 280 1012 334H1002Q1000 294 966 256L914 202Z"],
      ["SIDE-b-pillar", "M758 178H786V348H758Z"],
      ["SIDE-rear-rim", "M 230 567 a 52 52 0 1 0 104 0 a 52 52 0 1 0 -104 0 Z"],
      ["SIDE-rear-arch", "M172 567a110 120 0 0 1 220 0h-18a92 98 0 0 0 -184 0Z"],
      ["SIDE-front-rim", "M 1005 567 a 52 52 0 1 0 104 0 a 52 52 0 1 0 -104 0 Z"],
      ["SIDE-front-arch", "M947 567a110 120 0 0 1 220 0h-18a92 98 0 0 0 -184 0Z"],
      ["SIDE-rear-handle", "M 696 405 a 30 14 0 1 0 60 0 a 30 14 0 1 0 -60 0 Z"],
      ["SIDE-front-handle", "M 776 405 a 28 14 0 1 0 56 0 a 28 14 0 1 0 -56 0 Z"],
      ["SIDE-mirror", "M1020 272Q1022 262 1038 262Q1056 264 1056 290V334Q1054 350 1036 350Q1020 348 1020 338Z"],
    ],
    front: [
      ["front-whole", "M424 517L512 527H768L856 517L862 606L780 613H500L418 606Z"],
      ["front-right-bumper", "M424 517L512 527L500 613L418 606Z"],
      ["front-left-bumper", "M856 517L768 527L780 613L862 606Z"],
      ["bonnet", "M444 394Q520 422 640 423Q760 422 836 394Q828 432 788 462Q760 468 640 468Q520 468 492 462Q452 432 444 394Z"],
      ["roof", "M462 134Q470 125 500 122Q640 114 780 122Q810 125 818 134L816 171Q640 158 464 171Z"],
      ["right-a-pillar", "M444 178L460 174L424 342L412 350Z"],
      ["left-a-pillar", "M836 178L820 174L856 342L868 350Z"],
      ["right-mirror", "M 344 300 a 26 48 0 1 0 52 0 a 26 48 0 1 0 -52 0 Z"],
      ["left-mirror", "M 884 300 a 26 48 0 1 0 52 0 a 26 48 0 1 0 -52 0 Z"],
    ],
    rear: [
      ["rear-whole", "M402 535H878V612L866 622H414L402 612Z"],
      ["rear-left-bumper", "M402 535H492V622H414L402 612Z"],
      ["rear-right-bumper", "M878 535H788V622H866L878 612Z"],
      // Both rear doors, with holes for the two windows.
      ["boot", "M432 528L431 300L446 134Q448 122 462 121Q640 114 818 121Q832 122 834 134L849 300L848 528Z M476 166L458 298Q457 312 470 312H608Q622 312 622 298V163Q622 151 608 151L490 155Q478 156 476 166Z M804 166Q802 156 790 155L672 151Q658 151 658 163V298Q658 312 672 312H810Q823 312 822 298Z"],
      ["roof", "M446 116Q450 90 500 86Q640 80 780 86Q830 90 834 116Q640 108 446 116Z"],
      ["left-c-pillar", "M428 132L442 134L429 300V318H407Z"],
      ["right-c-pillar", "M852 132L838 134L851 300V318H873Z"],
    ],
  },
};

const isSide = (view: View) => view === "left" || view === "right";

export function vehicleShapes(vehicle: Vehicle, view: View): readonly Shape[] {
  if (vehicle === "suv") return shapesFor(view);
  const paths = isSide(view) ? BODIES[vehicle].side : BODIES[vehicle][view as "front" | "rear"];
  return paths.map(([key, path]) => ({ key: key.replace("SIDE", view), path, group: "" }));
}

export function vehiclePicture(vehicle: Vehicle, view: View) {
  return `/images/quote-car${vehicle === "suv" ? "" : `-${vehicle}`}-${isSide(view) ? "side" : view}.webp`;
}

/** Places the shapes on the 1000 x 562.5 scene: point = (shape + offset) * scale. */
export function shapePlacement(vehicle: Vehicle, view: View): { scale: number; x: number; y: number } {
  const side = isSide(view);
  if (vehicle === "suv") { const scale = side ? 1000 / 1774 : 1000 / 560; return { scale, x: 0, y: 31.25 / scale }; }
  if (vehicle === "sedan") return side ? { scale: 0.78125, x: -197, y: 130 } : { scale: 1000 / 832, x: view === "front" ? -14 : -834, y: -469 };
  if (vehicle === "van") return { scale: 1000 / 1280, x: 0, y: 0 };
  return side ? { scale: 1000 / 1280, x: 13, y: 37 } : { scale: 1000 / 1152, x: view === "front" ? 262 : -365, y: -617 };
}

/** Utes have a tailgate and tub sides, and vans a sliding door and rear doors, where other cars have a boot lid and rear quarter panels. */
export function vehicleWording(vehicle: Vehicle, text: string) {
  if (vehicle === "van") return text.replace("rear door", "sliding door").replace("Rear door", "Sliding door").replace("Boot lid", "Rear doors")
    .replace("rear quarter panel", "rear side panel").replace("Quarter panel", "Rear side panel");
  return vehicle === "ute" ? text.replace("Boot lid", "Tailgate").replace("rear quarter panel", "tub side").replace("Quarter panel", "Tub side") : text;
}
