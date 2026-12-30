// Cars often seen in Australia, one entry per shape, so a Garage car can show a picture of its exact model.
// The years are the model's Australian years, written from general knowledge rather than a dealer list. Every year of a
// shape shares one picture, so a small update to its lights or bumper isn't shown.
// How each picture was asked for, and the pictures themselves, are kept outside this public repository (docs/GARAGE_CAR_PAGE.md).
import type { Vehicle as Style } from "../quoting/vehicles.ts";

const CARS: Readonly<Record<string, readonly (readonly [model: string, style: Style, years: string])[]>> = {
  "Toyota": [
    ["Hilux", "ute", "1998-2004 2005-2014 2015-2019 2020-2025 2026-2026"], ["RAV4", "suv", "2001-2005 2006-2012 2013-2018 2019-2025 2026-2026"], ["Corolla", "hatch", "2002-2006 2007-2011 2013-2017 2019-2026"],
    ["Corolla", "sedan", "2002-2006 2008-2013 2014-2018 2020-2026"], ["Corolla Cross", "suv", "2022-2026"], ["Camry", "sedan", "2002-2005 2006-2011 2012-2016 2018-2023 2024-2026"],
    ["Aurion", "sedan", "2006-2011 2012-2017"], ["Yaris", "hatch", "2006-2011 2012-2019 2021-2026"], ["Yaris", "sedan", "2006-2016"], ["Yaris Cross", "suv", "2020-2026"], ["Echo", "hatch", "2000-2005"],
    ["C-HR", "suv", "2017-2023 2024-2026"], ["LandCruiser", "suv", "1998-2007 2008-2020 2022-2026"], ["LandCruiser", "ute", "2007-2023 2024-2026"], ["Prado", "suv", "1996-2002 2003-2009 2010-2023 2024-2026"],
    ["Kluger", "suv", "2003-2006 2007-2013 2014-2020 2021-2026"], ["Fortuner", "suv", "2016-2026"], ["FJ Cruiser", "suv", "2011-2016"], ["HiAce", "van", "1998-2004 2005-2018 2020-2026"],
    ["Tarago", "van", "2006-2019"], ["Prius", "hatch", "2004-2008 2009-2015 2016-2022"], ["Prius C", "hatch", "2012-2019"], ["86", "sedan", "2012-2021"], ["GR86", "sedan", "2022-2026"],
    ["GR Yaris", "hatch", "2020-2026"], ["bZ4X", "suv", "2024-2026"]
  ],
  "Ford": [
    ["Courier", "ute", "1999-2006"], ["Ranger", "ute", "2007-2011 2012-2021 2023-2026"], ["Everest", "suv", "2016-2021 2023-2026"], ["Escape", "suv", "2001-2005 2006-2012 2017-2019 2021-2023"],
    ["Kuga", "suv", "2013-2016"], ["EcoSport", "suv", "2013-2022"], ["Puma", "suv", "2020-2024"], ["Endura", "suv", "2019-2020"], ["Focus", "hatch", "2005-2008 2009-2011 2012-2017 2019-2022"],
    ["Focus", "sedan", "2005-2008 2009-2011 2012-2017"], ["Fiesta", "hatch", "2004-2008 2009-2012 2013-2019"], ["Mondeo", "hatch", "2007-2014 2015-2020"], ["Territory", "suv", "2005-2010 2012-2016"],
    ["Falcon", "sedan", "1998-2002 2003-2007 2008-2016"], ["Falcon", "ute", "2003-2007 2008-2016"], ["Transit", "van", "2006-2013 2015-2026"], ["Transit Custom", "van", "2014-2023 2024-2026"],
    ["F-150", "ute", "2023-2026"], ["Mustang Mach-E", "suv", "2023-2026"]
  ],
  "Mazda": [
    ["CX-5", "suv", "2012-2016 2017-2025 2026-2026"], ["CX-3", "suv", "2015-2025"], ["CX-30", "suv", "2020-2026"], ["CX-7", "suv", "2007-2012"], ["CX-8", "suv", "2018-2023"], ["CX-9", "suv", "2007-2015 2016-2023"],
    ["CX-60", "suv", "2023-2026"], ["CX-80", "suv", "2024-2026"], ["CX-90", "suv", "2023-2026"], ["CX-6e", "suv", "2026-2026"], ["BT-50", "ute", "2007-2011 2012-2019 2021-2026"], ["Tribute", "suv", "2001-2007"],
    ["3", "hatch", "2004-2008 2009-2013 2014-2018 2020-2026"], ["3", "sedan", "2004-2008 2009-2013 2014-2018 2020-2026"], ["2", "hatch", "2003-2007 2008-2013 2015-2025"], ["2", "sedan", "2015-2022"],
    ["6", "sedan", "2002-2007 2008-2012 2013-2023"], ["6", "hatch", "2002-2007 2008-2012"], ["323", "hatch", "1998-2003"]
  ],
  "Hyundai": [
    ["i30", "hatch", "2008-2011 2013-2016 2018-2026"], ["i30", "sedan", "2021-2026"], ["i20", "hatch", "2010-2015"], ["i40", "sedan", "2012-2018"], ["i45", "sedan", "2010-2014"],
    ["Sonata", "sedan", "2005-2009 2015-2019 2021-2026"], ["Tucson", "suv", "2004-2009 2016-2020 2022-2026"], ["ix35", "suv", "2010-2015"], ["Santa Fe", "suv", "2001-2005 2006-2012 2013-2017 2019-2023 2024-2026"],
    ["Palisade", "suv", "2021-2025"], ["Kona", "suv", "2018-2022 2024-2026"], ["Venue", "suv", "2020-2026"], ["Accent", "hatch", "2006-2010 2012-2019"], ["Accent", "sedan", "2012-2019"],
    ["Elantra", "sedan", "2001-2006 2007-2010 2012-2015 2017-2020"], ["Getz", "hatch", "2002-2005 2006-2011"], ["Veloster", "hatch", "2012-2017 2019-2021"], ["Ioniq", "hatch", "2019-2022"],
    ["Ioniq 5", "suv", "2021-2026"], ["Ioniq 6", "sedan", "2023-2026"], ["Inster", "suv", "2025-2026"], ["iLoad", "van", "2008-2020"], ["iMax", "van", "2008-2020"], ["Staria", "van", "2022-2026"]
  ],
  "Kia": [
    ["Sportage", "suv", "2005-2010 2011-2015 2016-2021 2022-2026"], ["Sorento", "suv", "2003-2009 2010-2014 2015-2019 2021-2026"], ["Seltos", "suv", "2020-2026"], ["Stonic", "suv", "2021-2026"],
    ["Niro", "suv", "2021-2026"], ["Soul", "suv", "2009-2013 2014-2018"], ["Cerato", "hatch", "2010-2012 2013-2017 2019-2024"], ["Cerato", "sedan", "2009-2012 2013-2017 2019-2024"], ["K4", "sedan", "2025-2026"],
    ["K4", "hatch", "2025-2026"], ["Optima", "sedan", "2011-2015 2016-2019"], ["Stinger", "sedan", "2017-2023"], ["Rio", "hatch", "2005-2011 2012-2016 2018-2023"], ["Rio", "sedan", "2005-2011 2012-2016"],
    ["Picanto", "hatch", "2016-2017 2018-2026"], ["Rondo", "van", "2008-2012 2013-2018"], ["Carnival", "van", "2006-2014 2015-2020 2021-2026"], ["EV3", "suv", "2025-2026"], ["EV5", "suv", "2024-2026"],
    ["EV6", "suv", "2021-2026"], ["EV9", "suv", "2023-2026"], ["Tasman", "ute", "2025-2026"]
  ],
  "Mitsubishi": [
    ["Triton", "ute", "1997-2005 2007-2014 2016-2018 2019-2023 2024-2026"], ["ASX", "suv", "2011-2019 2020-2024 2025-2026"], ["Outlander", "suv", "2003-2006 2007-2012 2013-2020 2022-2026"],
    ["Lancer", "sedan", "2003-2007 2008-2017"], ["Lancer", "hatch", "2008-2016"], ["Colt", "hatch", "2004-2011"], ["Mirage", "hatch", "2013-2022"], ["Mirage", "sedan", "2013-2017"], ["Magna", "sedan", "1997-2005"],
    ["380", "sedan", "2005-2008"], ["Pajero", "suv", "2000-2006 2007-2021"], ["Challenger", "suv", "2009-2015"], ["Pajero Sport", "suv", "2016-2025"], ["Eclipse Cross", "suv", "2018-2025"],
    ["Express", "van", "2020-2022"], ["Grandis", "van", "2004-2010"]
  ],
  "Nissan": [
    ["X-Trail", "suv", "2001-2007 2008-2013 2014-2021 2023-2026"], ["Navara", "ute", "1998-2005 2006-2014 2016-2025"], ["Qashqai", "suv", "2015-2021 2023-2026"], ["Dualis", "suv", "2007-2014"],
    ["Patrol", "suv", "1998-2012 2013-2026"], ["Pathfinder", "suv", "2005-2013 2014-2021 2022-2026"], ["Murano", "suv", "2005-2008 2009-2014"], ["Juke", "suv", "2014-2019 2021-2026"],
    ["Pulsar", "hatch", "2001-2005 2013-2017"], ["Pulsar", "sedan", "2000-2005 2013-2017"], ["Tiida", "hatch", "2006-2013"], ["Tiida", "sedan", "2006-2013"], ["Micra", "hatch", "2007-2010 2011-2016"],
    ["Maxima", "sedan", "2004-2008 2009-2013"], ["Altima", "sedan", "2013-2017"], ["Almera", "sedan", "2012-2014"], ["Leaf", "hatch", "2012-2017 2019-2025"]
  ],
  "Subaru": [
    ["Forester", "suv", "1997-2002 2003-2007 2008-2012 2013-2017 2019-2024 2025-2026"], ["XV", "suv", "2012-2016 2018-2022"], ["Crosstrek", "suv", "2023-2026"],
    ["Outback", "suv", "1999-2003 2004-2009 2010-2014 2015-2020 2021-2024"], ["Impreza", "hatch", "2001-2006 2007-2011 2012-2016 2017-2022 2023-2026"],
    ["Impreza", "sedan", "2001-2006 2007-2011 2012-2016 2017-2022"], ["WRX", "sedan", "2014-2021 2022-2026"], ["Liberty", "sedan", "1999-2003 2004-2009 2010-2014 2015-2020"], ["BRZ", "sedan", "2012-2021 2022-2026"],
    ["Tribeca", "suv", "2007-2013"]
  ],
  "Honda": [
    ["CR-V", "suv", "1997-2001 2002-2006 2007-2012 2013-2016 2018-2022 2024-2026"], ["HR-V", "suv", "2015-2021 2022-2026"], ["ZR-V", "suv", "2023-2026"],
    ["Civic", "hatch", "2001-2005 2012-2015 2017-2020 2022-2026"], ["Civic", "sedan", "2001-2005 2006-2011 2012-2015 2016-2020"], ["Jazz", "hatch", "2002-2008 2009-2013 2015-2020"],
    ["City", "sedan", "2009-2013 2014-2020"], ["Accord", "sedan", "2003-2007 2008-2012 2013-2018 2020-2023"], ["Accord Euro", "sedan", "2003-2007 2008-2015"], ["Odyssey", "van", "2004-2008 2009-2013 2014-2022"]
  ],
  "Volkswagen": [
    ["Golf", "hatch", "1999-2003 2004-2008 2009-2012 2013-2020 2022-2026"], ["Polo", "hatch", "2002-2009 2010-2017 2018-2026"], ["Jetta", "sedan", "2006-2010 2011-2017"], ["Passat", "sedan", "2006-2014 2015-2023"],
    ["Beetle", "hatch", "2000-2011 2012-2016"], ["Tiguan", "suv", "2008-2015 2017-2024 2025-2026"], ["Touareg", "suv", "2003-2010 2011-2018 2019-2026"], ["T-Cross", "suv", "2020-2026"],
    ["T-Roc", "suv", "2020-2026"], ["ID.4", "suv", "2024-2026"], ["Amarok", "ute", "2011-2022 2023-2026"], ["Transporter", "van", "2004-2015 2016-2024"], ["Caddy", "van", "2005-2015 2016-2020 2021-2026"],
    ["Crafter", "van", "2007-2017 2018-2026"]
  ],
  "Isuzu": [
    ["D-Max", "ute", "2008-2011 2012-2019 2021-2026"], ["MU-X", "suv", "2014-2020 2022-2026"]
  ],
  "MG": [
    ["ZS", "suv", "2018-2024 2025-2026"], ["HS", "suv", "2020-2023 2024-2026"], ["MG3", "hatch", "2018-2023 2024-2026"], ["MG4", "hatch", "2023-2026"], ["MG5", "sedan", "2023-2025"]
  ],
  "Suzuki": [
    ["Swift", "hatch", "2005-2010 2011-2016 2018-2023 2024-2026"], ["Grand Vitara", "suv", "1998-2005 2006-2015"], ["Vitara", "suv", "2015-2025"], ["Jimny", "suv", "1998-2018 2019-2026"],
    ["SX4", "hatch", "2007-2013"], ["S-Cross", "suv", "2014-2021 2022-2025"], ["Alto", "hatch", "2009-2014"], ["Celerio", "hatch", "2015-2017"], ["Baleno", "hatch", "2016-2021"],
    ["Ignis", "hatch", "2001-2005 2017-2024"], ["Kizashi", "sedan", "2010-2015"], ["Fronx", "suv", "2025-2026"], ["APV", "van", "2005-2016"]
  ],
  "Tesla": [
    ["Model 3", "sedan", "2019-2023 2024-2026"], ["Model S", "sedan", "2014-2022"], ["Model X", "suv", "2016-2022"], ["Model Y", "suv", "2022-2024 2025-2026"]
  ],
  "BYD": [
    ["Atto 2", "suv", "2025-2026"], ["Atto 3", "suv", "2022-2026"], ["Dolphin", "hatch", "2023-2026"], ["Seal", "sedan", "2023-2026"], ["Sealion 6", "suv", "2024-2026"], ["Sealion 7", "suv", "2025-2026"],
    ["Shark 6", "ute", "2024-2026"], ["Atto 1", "hatch", "2025-2026"]
  ],
  "GWM": [
    ["Ute", "ute", "2021-2025"], ["Cannon Alpha", "ute", "2024-2026"], ["Haval Jolion", "suv", "2021-2025"], ["Haval H6", "suv", "2021-2025"], ["Haval H2", "suv", "2015-2020"], ["Ora", "hatch", "2023-2025"],
    ["Tank 300", "suv", "2023-2026"], ["Tank 500", "suv", "2024-2026"]
  ],
  "Great Wall": [
    ["V240", "ute", "2009-2014"], ["X240", "suv", "2009-2014"], ["Steed", "ute", "2016-2020"]
  ],
  "Chery": [
    ["Omoda 5", "suv", "2023-2025"], ["Tiggo 4", "suv", "2024-2026"], ["Tiggo 7", "suv", "2023-2026"], ["Tiggo 8", "suv", "2024-2026"], ["C5", "suv", "2025-2026"]
  ],
  "Geely": [
    ["EX5", "suv", "2025-2026"], ["EX2", "hatch", "2026-2026"], ["Starray", "suv", "2025-2026"]
  ],
  "Jaecoo": [
    ["J5", "suv", "2026-2026"], ["J7", "suv", "2025-2026"], ["J8", "suv", "2025-2026"]
  ],
  "Zeekr": [
    ["7X", "suv", "2025-2026"], ["X", "suv", "2024-2026"]
  ],
  "Xpeng": [
    ["G6", "suv", "2024-2026"]
  ],
  "SsangYong": [
    ["Musso", "ute", "2018-2026"], ["Rexton", "suv", "2018-2025"], ["Korando", "suv", "2019-2024"], ["Actyon Sports", "ute", "2007-2016"]
  ],
  "KGM": [
    ["Torres", "suv", "2024-2026"]
  ],
  "LDV": [
    ["T60", "ute", "2018-2024"], ["G10", "van", "2015-2024"], ["V80", "van", "2013-2020"], ["Deliver 9", "van", "2020-2026"], ["D90", "suv", "2017-2025"]
  ],
  "Polestar": [
    ["2", "sedan", "2022-2025"]
  ],
  "Cupra": [
    ["Formentor", "suv", "2022-2026"]
  ],
  "Mercedes-Benz": [
    ["A-Class", "hatch", "2013-2017 2019-2026"], ["A-Class", "sedan", "2019-2026"], ["B-Class", "hatch", "2005-2011 2012-2018"], ["C-Class", "sedan", "2001-2006 2007-2013 2014-2021 2022-2026"],
    ["CLA", "sedan", "2013-2019 2020-2025"], ["E-Class", "sedan", "2002-2008 2009-2016 2017-2023"], ["GLA", "suv", "2014-2019 2021-2026"], ["GLB", "suv", "2020-2026"], ["GLC", "suv", "2015-2022 2023-2026"],
    ["GLE", "suv", "2015-2018 2020-2026"], ["GLS", "suv", "2016-2019 2020-2026"], ["M-Class", "suv", "2005-2011 2012-2015"], ["EQA", "suv", "2021-2026"], ["X-Class", "ute", "2018-2020"],
    ["Sprinter", "van", "2007-2017 2019-2026"], ["Vito", "van", "2004-2014 2015-2026"], ["Valente", "van", "2012-2023"], ["V-Class", "van", "2015-2026"]
  ],
  "BMW": [
    ["1 Series", "hatch", "2005-2011 2012-2018 2020-2024 2025-2026"], ["3 Series", "sedan", "1999-2004 2005-2011 2012-2018 2019-2026"], ["5 Series", "sedan", "2004-2009 2010-2016 2017-2023"],
    ["X1", "suv", "2010-2015 2016-2021 2023-2026"], ["X2", "suv", "2018-2023"], ["X3", "suv", "2004-2010 2011-2016 2018-2024 2025-2026"], ["X4", "suv", "2014-2017 2019-2025"],
    ["X5", "suv", "2001-2006 2007-2013 2014-2017 2019-2026"], ["X6", "suv", "2008-2014 2020-2026"], ["X7", "suv", "2019-2026"]
  ],
  "Audi": [
    ["A1", "hatch", "2011-2018 2019-2025"], ["A3", "hatch", "2004-2012 2013-2020 2022-2026"], ["A3", "sedan", "2014-2020 2022-2026"], ["A4", "sedan", "2005-2008 2009-2015 2016-2024"],
    ["A6", "sedan", "2005-2011 2012-2018"], ["Q2", "suv", "2017-2025"], ["Q3", "suv", "2012-2018 2020-2024"], ["Q5", "suv", "2009-2016 2018-2024"], ["Q7", "suv", "2006-2015 2016-2025"], ["Q8", "suv", "2019-2026"],
    ["Q4 e-tron", "suv", "2024-2026"]
  ],
  "Renault": [
    ["Master", "van", "2011-2023"], ["Trafic", "van", "2004-2014 2015-2026"], ["Kangoo", "van", "2010-2020"], ["Koleos", "suv", "2008-2015 2016-2024"], ["Captur", "suv", "2015-2020 2021-2024"],
    ["Clio", "hatch", "2013-2019"], ["Megane", "hatch", "2010-2015 2016-2021"], ["Arkana", "suv", "2021-2025"]
  ],
  "Volvo": [
    ["XC40", "suv", "2018-2025"], ["XC60", "suv", "2009-2017 2018-2025"], ["XC90", "suv", "2003-2014 2015-2025"], ["EX30", "suv", "2024-2026"], ["S60", "sedan", "2011-2018"], ["V40", "hatch", "2013-2019"]
  ],
  "Lexus": [
    ["IS", "sedan", "1999-2005 2006-2013 2014-2025"], ["ES", "sedan", "2013-2018 2019-2025"], ["CT", "hatch", "2011-2021"], ["UX", "suv", "2019-2026"], ["LBX", "suv", "2024-2026"],
    ["NX", "suv", "2015-2021 2022-2026"], ["RX", "suv", "2003-2008 2009-2015 2016-2022 2023-2026"], ["LX", "suv", "2008-2021 2022-2026"], ["GX", "suv", "2024-2026"]
  ],
  "Holden": [
    ["Commodore", "sedan", "1997-2002 2003-2006 2007-2012 2013-2017 2018-2020"], ["Commodore", "ute", "2001-2006 2007-2017"], ["Ute", "ute", "2001-2006 2007-2017"], ["Calais", "sedan", "2007-2012 2013-2017"],
    ["Berlina", "sedan", "2007-2012"], ["Statesman", "sedan", "2007-2010"], ["Caprice", "sedan", "2007-2017"], ["Rodeo", "ute", "1998-2002 2003-2008"], ["Colorado", "ute", "2008-2011 2012-2020"],
    ["Colorado 7", "suv", "2012-2016"], ["Trailblazer", "suv", "2016-2020"], ["Captiva", "suv", "2006-2010 2011-2018"], ["Equinox", "suv", "2017-2020"], ["Acadia", "suv", "2018-2020"], ["Trax", "suv", "2014-2020"],
    ["Astra", "hatch", "1998-2004 2005-2009 2017-2020"], ["Astra", "sedan", "1998-2005 2017-2019"], ["Cruze", "sedan", "2010-2016"], ["Cruze", "hatch", "2011-2016"],
    ["Barina", "hatch", "2001-2005 2006-2011 2012-2018"], ["Barina", "sedan", "2012-2018"], ["Barina Spark", "hatch", "2010-2015"], ["Spark", "hatch", "2016-2018"], ["Viva", "hatch", "2005-2009"],
    ["Epica", "sedan", "2007-2011"], ["Malibu", "sedan", "2013-2016"], ["Vectra", "sedan", "1997-2002 2003-2006"]
  ],
  "Jeep": [
    ["Grand Cherokee", "suv", "1999-2004 2005-2010 2011-2021 2022-2025"], ["Cherokee", "suv", "2002-2007 2008-2013 2014-2020"], ["Compass", "suv", "2007-2016 2017-2025"], ["Patriot", "suv", "2007-2016"],
    ["Renegade", "suv", "2015-2019"], ["Wrangler", "suv", "2007-2017 2018-2026"], ["Gladiator", "ute", "2020-2024"]
  ],
  "Land Rover": [
    ["Discovery", "suv", "1999-2004 2005-2009 2010-2016 2017-2026"], ["Discovery Sport", "suv", "2015-2026"], ["Freelander 2", "suv", "2007-2014"], ["Defender", "suv", "2020-2026"],
    ["Range Rover", "suv", "2002-2012 2013-2021 2022-2026"], ["Range Rover Sport", "suv", "2005-2013 2014-2022 2023-2026"], ["Range Rover Evoque", "suv", "2011-2018 2019-2026"],
    ["Range Rover Velar", "suv", "2017-2026"]
  ],
  "Skoda": [
    ["Fabia", "hatch", "2015-2021 2022-2026"], ["Octavia", "sedan", "2014-2020 2021-2026"], ["Kamiq", "suv", "2020-2026"], ["Karoq", "suv", "2018-2026"], ["Kodiaq", "suv", "2017-2024"], ["Yeti", "suv", "2011-2017"]
  ],
  "Porsche": [
    ["Cayenne", "suv", "2003-2010 2011-2017 2018-2026"], ["Macan", "suv", "2014-2023 2024-2026"]
  ],
  "Mini": [
    ["Cooper", "hatch", "2002-2006 2007-2013 2014-2023 2024-2026"], ["Countryman", "suv", "2011-2016 2017-2023 2024-2026"]
  ],
  "Peugeot": [
    ["207", "hatch", "2007-2012"], ["208", "hatch", "2012-2019"], ["307", "hatch", "2002-2008"], ["308", "hatch", "2008-2013 2014-2021"], ["2008", "suv", "2013-2019 2020-2025"],
    ["3008", "suv", "2010-2016 2017-2024"], ["Expert", "van", "2019-2025"]
  ],
  "Citroen": [
    ["C3", "hatch", "2010-2016 2018-2023"], ["C4", "hatch", "2005-2010"], ["Berlingo", "van", "2008-2018"]
  ],
  "Fiat": [
    ["500", "hatch", "2008-2023"], ["Ducato", "van", "2007-2023"], ["Freemont", "suv", "2013-2016"]
  ],
  "Dodge": [
    ["Journey", "suv", "2008-2015"], ["Caliber", "hatch", "2006-2011"]
  ],
  "Chrysler": [
    ["300", "sedan", "2005-2011 2012-2021"]
  ],
  "Ram": [
    ["1500", "ute", "2019-2026"]
  ],
  "Chevrolet": [
    ["Silverado 1500", "ute", "2020-2026"]
  ],
  "Alfa Romeo": [
    ["Giulietta", "hatch", "2011-2020"], ["Giulia", "sedan", "2017-2025"], ["Stelvio", "suv", "2018-2025"]
  ],
  "Jaguar": [
    ["F-Pace", "suv", "2016-2025"], ["E-Pace", "suv", "2018-2024"], ["XF", "sedan", "2008-2015"], ["XE", "sedan", "2015-2020"]
  ],
  "Genesis": [
    ["GV70", "suv", "2021-2026"]
  ],
  "Infiniti": [
    ["Q50", "sedan", "2014-2019"]
  ],
  "Daihatsu": [
    ["Sirion", "hatch", "2005-2008"], ["Terios", "suv", "2006-2016"]
  ],
  "Mahindra": [
    ["Pik-Up", "ute", "2010-2026"]
  ],
  "Foton": [
    ["Tunland", "ute", "2012-2020"]
  ],
  "HSV": [
    ["Clubsport", "sedan", "2007-2017"]
  ],
};

type Shape = Readonly<{ id: string; make: string; model: string; style: Style; from: number; to: number }>;
export const SHAPES: readonly Shape[] = Object.entries(CARS).flatMap(([make, models]) => models.flatMap(([model, style, years]) => years.split(" ").map(range => {
  const [from, to] = range.split("-").map(Number);
  return { id: `${make} ${model} ${style} ${from}`, make, model, style, from, to };
})));

const plain = (value: string) => value.normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "");
/** Haval is sold as a make of its own and as a GWM. */
const MAKES: Record<string, readonly [make: string, model?: string]> = { haval: ["gwm", "haval"], mercedes: ["mercedesbenz"], vw: ["volkswagen"] };
const MODELS: Record<string, string> = { "toyota landcruiserprado": "prado", "gwm cannon": "ute", "gwm havalute": "ute" };
/** One spelling for a make and model, so "MAZDA" with "Mazda3" and "Mazda" with "3" are the same car. */
function nameOf(make: string, model: string) {
  const written = plain(make), [brand, before = ""] = MAKES[written] ?? [written];
  let name = plain(model);
  if (name.startsWith(written) && name !== written) name = name.slice(written.length);
  name = `${brand} ${before}${name}`;
  return MODELS[name] ? `${brand} ${MODELS[name]}` : name;
}
const NAMED = SHAPES.map(shape => ({ shape, name: nameOf(shape.make, shape.model) }));

/** Utes only ever sold here with one cab. Of every other ute the picture shows the double cab. */
const ONE_CAB = new Set(["ford falcon", "holden commodore", "holden ute", "byd shark6", "ram 1500", "ford f150", "chevrolet silverado1500", "ssangyong musso", "ssangyong actyonsports", "jeep gladiator", "mercedesbenz xclass"]);
export const CABS = ["Double cab", "Extra cab", "Single cab"] as const;
const CAB_WORDS: Readonly<Record<(typeof CABS)[number], RegExp>> = {
  "Double cab": /\b(double|dual|crew)[ -]?cab\b/i, "Extra cab": /\b(extra|extended|space|super|king|club|freestyle)[ -]?cab\b/i, "Single cab": /\bsingle[ -]?cab\b/i,
};
/** The cab a ute's variant names, such as "SR5 double cab". */
export const cabOf = (variant?: string | null) => CABS.find(cab => CAB_WORDS[cab].test(variant ?? "")) ?? null;
/** The variant with this cab in place of the one it named. */
export function withCab(variant: string, cab: string) {
  const rest = CABS.reduce((text, name) => text.replace(CAB_WORDS[name], ""), variant).replace(/\s+/g, " ").trim();
  return [rest, cab].filter(Boolean).join(" ");
}
/** Whether the cab decides which picture is right. */
export function asksCab({ make, model, body_style }: { make: string; model: string; body_style?: string | null }) {
  const name = nameOf(make, model);
  return body_style === "ute" && !ONE_CAB.has(name) && NAMED.some(item => item.name === name && item.shape.style === "ute");
}

/**
 * The shape a car is, or null. A plate gives a range of years, which can start or end in the next shape, so the shape with
 * most of those years is used: another year of the same model is a small detail (Marcel's rule), another model or style isn't.
 */
export function shapeOf({ make, model, body_style, year, year_to }: { make: string; model: string; body_style?: string | null; year: number | null; year_to?: number | null }): Shape | null {
  if (year === null) return null;
  const wanted = nameOf(make, model), last = year_to ?? year;
  const shared = (shape: Shape) => Math.min(last, shape.to) - Math.max(year, shape.from) + 1;
  const [best] = NAMED.filter(({ shape, name }) => name === wanted && shape.style === body_style).map(({ shape }) => shape).sort((a, b) => shared(b) - shared(a));
  return best && shared(best) * 2 > last - year + 1 ? best : null;
}
