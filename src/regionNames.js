// ---------------------------------------------------------------------------
// Other names people, spreadsheets and statistical agencies use for the
// countries on the map. Natural Earth supplies one display name ("United States
// of America", "Dem. Rep. Congo") and leaves the two-letter code of many small
// countries, and of France and Norway, blank.
//
// One line per country: region key, two-letter code, then any other names.
// Case, accents, punctuation, a leading "the" and St/Saint are handled by
// `foldName`, so a variant that differs only in those is not listed. A name
// that could mean two countries ("Korea") stays out: an unmatched row is
// reported, a wrong match is not.
// ---------------------------------------------------------------------------
const COUNTRY_NAMES = `
ABW AW
AFG AF
AGO AO
AIA AI
ALB AL
ALD AX|Aland Islands
AND AD
ARE AE|UAE|U.A.E.|Emirates
ARG AR
ARM AM
ASM AS
ATA AQ
ATF TF|French Southern Territories
ATG AG
AUS AU
AUT AT
AZE AZ
BDI BI
BEL BE
BEN BJ
BFA BF
BGD BD
BGR BG
BHR BH
BHS BS|Bahamas, The
BIH BA|Bosnia|Bosnia-Herzegovina
BLM BL
BLR BY
BLZ BZ
BMU BM
BOL BO|Bolivia, Plurinational State of|Plurinational State of Bolivia
BRA BR
BRB BB
BRN BN|Brunei Darussalam
BTN BT
BWA BW
CAF CF|CAR
CAN CA
CHE CH
CHL CL
CHN CN|People's Republic of China|PRC|China, mainland|Mainland China
CIV CI|Cote d'Ivoire|Ivory Coast
CMR CM
COD CD|DR Congo|DRC|D.R. Congo|Congo, Dem. Rep.|Congo, Democratic Republic|Congo, Democratic Republic of the|Congo, The Democratic Republic of the|Congo-Kinshasa|Congo (Kinshasa)|Zaire
COG CG|Congo, Rep.|Congo, Republic of|Congo, Republic of the|Congo Republic|Congo-Brazzaville|Congo (Brazzaville)
COK CK
COL CO
COM KM
CPV CV|Cabo Verde
CRI CR
CUB CU
CUW CW
CYM KY
CYP CY
CZE CZ|Czech Republic
DEU DE
DJI DJ
DMA DM
DNK DK
DOM DO
DZA DZ
ECU EC
EGY EG|Egypt, Arab Rep.|Arab Republic of Egypt
ERI ER
ESH EH
ESP ES
EST EE
ETH ET
FIN FI
FJI FJ
FLK FK|Falkland Islands (Malvinas)|Malvinas
FRA FR
FRO FO|Faeroe Islands
FSM FM|Micronesia|Micronesia, Fed. Sts.|Micronesia (Federated States of)|Micronesia, Federated States of
GAB GA
GBR GB|UK|U.K.|Britain|Great Britain|United Kingdom of Great Britain and Northern Ireland
GEO GE
GGY GG
GHA GH
GIB GI
GIN GN
GMB GM|Gambia, The
GNB GW
GNQ GQ
GRC GR
GRD GD
GRL GL
GTM GT
GUM GU
GUY GY
HKG HK|Hong Kong|Hong Kong SAR|Hong Kong SAR, China|China, Hong Kong SAR
HMD HM
HND HN
HRV HR
HTI HT
HUN HU
IDN ID
IMN IM
IND IN
IOT IO
IRL IE|Republic of Ireland
IRN IR|Iran, Islamic Rep.|Iran (Islamic Republic of)|Iran, Islamic Republic of|Islamic Republic of Iran
IRQ IQ
ISL IS
ISR IL
ITA IT
JAM JM
JEY JE
JOR JO
JPN JP
KAZ KZ
KEN KE
KGZ KG|Kyrgyz Republic
KHM KH
KIR KI
KNA KN
KOR KR|Korea, Rep.|Republic of Korea|Korea, Republic of|Korea, South|S. Korea
KOS XK|XKX
KWT KW
LAO LA|Lao PDR|Lao People's Democratic Republic
LBN LB
LBR LR
LBY LY
LCA LC
LIE LI
LKA LK
LSO LS
LTU LT
LUX LU
LVA LV
MAC MO|Macau|Macao|Macau SAR|Macao SAR, China|China, Macao SAR
MAF MF|St. Martin (French part)
MAR MA
MCO MC
MDA MD|Republic of Moldova|Moldova, Republic of
MDG MG
MDV MV
MEX MX
MHL MH
MKD MK|Macedonia|Macedonia, FYR|FYR Macedonia|Republic of North Macedonia
MLI ML
MLT MT
MMR MM|Burma|Myanmar (Burma)
MNE ME
MNG MN
MNP MP
MOZ MZ
MRT MR
MSR MS
MUS MU
MWI MW
MYS MY
NAM NA
NCL NC
NER NE
NFK NF
NGA NG
NIC NI
NIU NU
NLD NL|Holland
NOR NO
NPL NP
NRU NR|Naoero
NZL NZ
OMN OM
PAK PK
PAN PA
PCN PN|Pitcairn
PER PE
PHL PH
PLW PW
PNG PG
POL PL
PRI PR|Puerto Rico (US)
PRK KP|Korea, Dem. People's Rep.|Democratic People's Republic of Korea|Korea, Democratic People's Republic of|Korea, North|N. Korea|DPRK
PRT PT
PRY PY
PSE PS|West Bank and Gaza|State of Palestine|Palestine, State of|Palestinian Territories|Occupied Palestinian Territory
PYF PF
QAT QA
ROU RO
RUS RU|Russian Federation
RWA RW
SAU SA
SDN SD
SEN SN
SGP SG
SGS GS|South Georgia and the South Sandwich Islands
SHN SH
SLB SB
SLE SL
SLV SV
SMR SM
SOM SO|Somalia, Fed. Rep.
SPM PM
SRB RS
SSD SS
STP ST
SUR SR
SVK SK|Slovak Republic
SVN SI
SWE SE
SWZ SZ|Swaziland
SXM SX|Sint Maarten (Dutch part)
SYC SC
SYR SY|Syrian Arab Republic
TCA TC
TCD TD
TGO TG
THA TH
TJK TJ
TKM TM
TLS TL
TON TO
TTO TT
TUN TN
TUR TR|Turkiye
TUV TV
TWN TW|Taiwan, China|Taiwan, Province of China|Chinese Taipei
TZA TZ|Tanzania, United Republic of
UGA UG
UKR UA
UMI UM
URY UY
USA US|United States|U.S.|U.S.A.|America
UZB UZ
VAT VA|Vatican City|Holy See
VCT VC
VEN VE|Venezuela, RB|Venezuela (Bolivarian Republic of)|Venezuela, Bolivarian Republic of
VGB VG|Virgin Islands (British)|Virgin Islands, British
VIR VI|Virgin Islands (U.S.)|Virgin Islands, U.S.|US Virgin Islands|U.S. Virgin Islands
VNM VN|Viet Nam
VUT VU
WLF WF|Wallis and Futuna Islands
WSM WS
YEM YE|Yemen, Rep.
ZAF ZA
ZMB ZM
ZWE ZW
`;

/** key → { code: 'US', names: ['United States', …] } */
export const COUNTRY_ALIASES = new Map(COUNTRY_NAMES.trim().split('\n').map((line) => {
  const [code, ...names] = line.slice(4).split('|');
  return [line.slice(0, 3), { code, names }];
}));

/** One spelling for names that differ only in case, accents, punctuation, "the", "&" or St/Saint. */
export function foldName(text) {
  return String(text ?? '')
    .normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`´.]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^the /, '')
    .replace(/\bst\b/g, 'saint');
}
