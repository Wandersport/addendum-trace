import type { TenderCaseDefinition } from './types.ts';

export const TENDER_CASES: TenderCaseDefinition[] = [
  {
    id: 'eu-solar-microgrid',
    shortLabel: 'EU Solar Microgrid',
    title: 'Port Solar Microgrid & Armored Cable Ducting',
    buyer: 'València Port Infrastructure Authority (Fictional)',
    jurisdiction: 'EU',
    referenceCode: 'TED-2027-0412-ES',
    currency: 'EUR',
    submissionWindow: 'Closes 2027-02-18 14:00 CET',
    scenarioSummary:
      'Municipal port microgrid tender hit by two late addenda featuring a 50x cable unit flip (per meter to per 50m roll), an ISO 9001 negated mandate with compliance audit fee, a freight Incoterms footnote shift requiring crane offload review, a chained Addendum 2 partial revert on trench ducting quantity, and an EN 62446-1 standard update.',
    baseline: {
      id: 'base-eu-solar',
      kind: 'baseline',
      addendumSeq: 0,
      title: 'Base RFP: Solar Microgrid Works Package B',
      reference: 'RFP-VPA-2027-B0',
      issuedDate: '2027-01-08',
      text: `# Port Solar Microgrid & Armored Cable Ducting (TED-2027-0412-ES)

## Section 1: Medium Voltage Cabling
[C-1.1] Armored HV feeder cable Cu 3x185mm2 shall be supplied at quantity 400, priced per meter for direct duct pull between Substation S2 and Berth 4.
[C-1.2] String inverter wall cabinets 50kVA rated IP65: supply quantity 12 cabinets including mounting rails and DC isolators.

## Section 2: Quality Assurance & Standards
[C-2.1] Third-party ISO 9001 quality management certification is optional for lot suppliers with under EUR 2 million annual turnover.
[C-2.2] Commissioning test records shall conform to EN 62446-1:2016 photovoltaic array verification procedures and IEC 60502-2 cable termination guidance.

## Section 3: Civil Works & Warranty
[C-3.1] Equipment defects liability warranty shall remain valid for 24 months following provisional acceptance certificate signature.
[C-3.2] Reinforced HDPE twin-wall trench ducting 160mm: furnish quantity 600 meters including warning tape and spacer saddles.

## Section 4: Logistics Footnotes
[FN-1] (footnote ref: C-4.1) Delivery terms are DAP dockside València Port Berth 4; terminal gantry offloading is provided by the contracting authority.`,
    },
    addenda: [
      {
        id: 'add1-eu-solar',
        kind: 'addendum',
        addendumSeq: 1,
        title: 'Addendum 1: Technical Clarifications & Extended Civil Scope',
        reference: 'ADD-VPA-2027-01',
        issuedDate: '2027-01-29',
        text: `# Official Addendum 1 (ADD-VPA-2027-01)

## Section 1: Medium Voltage Cabling
[C-1.1] (amends C-1.1) Armored HV feeder cable Cu 3x185mm2 shall be supplied at quantity 400, priced per 50m roll for direct duct pull between Substation S2 and Berth 4. Confirm reel drum count prior to dispatch.
[C-1.2] (amends C-1.2) String inverter wall cabinets 50kVA rated IP65: supply quantity 14 cabinets including mounting rails and DC isolators.

## Section 2: Quality Assurance & Standards
[C-2.1] (amends C-2.1) Third-party ISO 9001 quality management certification is mandatory within 14 calendar days of award notice; include a fixed compliance audit fee of €3,500.00.
[C-2.2] (amends C-2.2) Commissioning test records shall conform to EN 62446-1:2016/A1:2018 photovoltaic array verification procedures and IEC 60502-2 cable termination guidance.

## Section 3: Civil Works & Warranty
[C-3.1] (amends C-3.1) Equipment defects liability warranty shall remain valid for 60 months following provisional acceptance certificate signature; reserve €2,400.00 fixed fee for extended coverage.
[C-3.2] (amends C-3.2) Reinforced HDPE twin-wall trench ducting 160mm: furnish quantity 900 meters including warning tape and spacer saddles.

## Section 4: Logistics Footnotes
[FN-1] (footnote ref: C-4.1) Delivery terms are DDP bonded yard València Port North Gate, including crane offload to plinth pads as directed by the harbor master.`,
      },
      {
        id: 'add2-eu-solar',
        kind: 'addendum',
        addendumSeq: 2,
        title: 'Addendum 2: Partial Revert on Trench Ducting Scope',
        reference: 'ADD-VPA-2027-02',
        issuedDate: '2027-02-09',
        text: `# Official Addendum 2 (ADD-VPA-2027-02)

## Section 3: Civil Works & Warranty
[C-3.2] (partially reverts Addendum 1 on C-3.2 regarding ducting quantity) Reinforced HDPE twin-wall trench ducting 160mm: furnish quantity 750 meters including warning tape and spacer saddles. Addendum 1 warranty term of 60 months in C-3.1 remains effective.`,
      },
    ],
    boqCsv: `line_id,category,clause_ref,description,unit,quantity,unit_cost,unit_price,vat_percent,shipping_flag,notes
BOQ-101,Electrical,C-1.1,"Armored HV feeder cable Cu 3x185mm2",meter,400,18.50,24.00,21,false,"Baseline priced per single meter"
BOQ-102,Electrical,C-1.2,"String inverter wall cabinet 50kVA IP65",cabinet,12,4800.00,6150.00,21,false,"Includes mounting rails"
BOQ-201,Compliance,C-2.1,"Third-party ISO 9001 audit and dossier",lot,1,0.00,0.00,21,false,"Optional in baseline RFP"
BOQ-202,Testing,C-2.2,"PV array commissioning test pack EN 62446-1",lot,1,2100.00,2850.00,21,false,"External standard verification pending"
BOQ-301,Warranty,C-3.1,"Extended equipment warranty reserve",lot,1,1800.00,2400.00,21,false,"Baseline 24 months"
BOQ-302,Civil,C-3.2,"Reinforced HDPE twin-wall trench ducting 160mm",meter,600,14.20,19.00,21,false,"Chained override in Add 1 and Add 2"
BOQ-401,Logistics,C-4.1,"Port haulage, customs, and unloading",lot,1,6400.00,8200.00,21,true,"Freight footnote target line"`,
    offlineStandardFixtures: [
      {
        code: 'EN 62446-1:2016/A1:2018',
        status: 'offline_sample_fixture',
        title: 'Synthetic offline fixture: Photovoltaic systems testing and documentation amendment',
        url: 'https://example.invalid/standards/en-62446-1-2016-a1-2018',
        fetchedAt: '2027-02-09T10:15:00Z',
        snippet: 'Offline test fixture only: Amendment A1 expands thermographic inspection documentation and category 2 test checklist expectations.',
        snippetSha256: '00000000000000000000000000000000000000000000000000000000fixture1',
        clauseIds: ['C-2.2'],
        provider: 'fixture',
      },
      {
        code: 'IEC 60502-2',
        status: 'offline_sample_fixture',
        title: 'Synthetic offline fixture: Power cables with extruded insulation for rated voltages 6 kV to 30 kV',
        url: 'https://example.invalid/standards/iec-60502-2',
        fetchedAt: '2027-02-09T10:15:00Z',
        snippet: 'Offline test fixture only: References routine partial-discharge testing and drum bending radius handling rules for armored HV cables.',
        snippetSha256: '00000000000000000000000000000000000000000000000000000000fixture2',
        clauseIds: ['C-2.2'],
        provider: 'fixture',
      },
    ],
  },
  {
    id: 'us-water-telemetry',
    shortLabel: 'US Water SCADA',
    title: 'Regional SCADA Telemetry & Lift Station Conduit Retrofit',
    buyer: 'Cascadia Regional Water District (Fictional)',
    jurisdiction: 'US',
    referenceCode: 'CRWD-RFP-2027-118',
    currency: 'USD',
    submissionWindow: 'Closes 2027-02-24 16:00 PST',
    scenarioSummary:
      'US utility modernization bid affected by three addenda: a 100x stainless conduit unit flip (per foot to per 100ft spool), a UL 508A negated mandate, a FOB Origin to FOB Destination Inside Delivery liftgate footnote, chained spare RTU kit overrides, and a NIST SP 800-82 Rev. 3 cybersecurity update.',
    baseline: {
      id: 'base-us-water',
      kind: 'baseline',
      addendumSeq: 0,
      title: 'Base RFP: SCADA Lift Station Package 3',
      reference: 'RFP-CRWD-118-0',
      issuedDate: '2027-01-12',
      text: `# Regional SCADA Telemetry & Lift Station Conduit Retrofit (CRWD-RFP-2027-118)

## Section 1: Field Conduit & Enclosures
[C-1.1] Type 316L stainless instrumentation conduit 3/4-inch: supply quantity 120, priced per foot for corrosive wet-well routing.
[C-1.2] Spare cellular RTU telemetry kits with dual antenna whip: provide quantity 10 units for district maintenance depot.

## Section 2: Safety & Cybersecurity Compliance
[C-2.1] UL 508A industrial control panel certification is waived for phase 1 retrofit stations.
[C-2.2] Network segmentation controls shall reference NIST SP 800-82 Rev. 2 guidance and AWWA C900 pipe sleeve interfaces.

## Section 3: Backup Runtime & Delivery
[C-3.1] Sealed lithium battery bank shall sustain telemetry polling for 8 hours without utility power.
[C-3.2] Substation commissioning schedule allows 16 weeks from notice to proceed.

## Section 4: Shipping Terms
[FN-1] (footnote ref: C-4.1) Freight terms are FOB Origin vendor loading dock; district carrier manages transit and site offload.`,
    },
    addenda: [
      {
        id: 'add1-us-water',
        kind: 'addendum',
        addendumSeq: 1,
        title: 'Addendum 1: Conduit Packaging & UL Panel Mandate',
        reference: 'ADD-CRWD-118-1',
        issuedDate: '2027-01-27',
        text: `# Official Addendum 1 (ADD-CRWD-118-1)

## Section 1: Field Conduit & Enclosures
[C-1.1] (amends C-1.1) Type 316L stainless instrumentation conduit 3/4-inch: supply quantity 120, priced per 100ft spool for corrosive wet-well routing.
[C-1.2] (amends C-1.2) Spare cellular RTU telemetry kits with dual antenna whip: provide quantity 22 units for district maintenance depot.

## Section 2: Safety & Cybersecurity Compliance
[C-2.1] (amends C-2.1) UL 508A industrial control panel certification is mandatory within 21 calendar days prior to factory witness test; budget a fixed fee of $4,200.00.
[C-2.2] (amends C-2.2) Network segmentation controls shall reference NIST SP 800-82 Rev. 3 guidance and AWWA C900 pipe sleeve interfaces.

## Section 3: Backup Runtime & Delivery
[C-3.1] (amends C-3.1) Sealed lithium battery bank shall sustain telemetry polling for 24 hours without utility power.

## Section 4: Shipping Terms
[FN-1] (footnote ref: C-4.1) Freight terms are FOB Destination, Inside Delivery to Pump House B with liftgate offload and rigging subject to field engineer direction.`,
      },
      {
        id: 'add2-us-water',
        kind: 'addendum',
        addendumSeq: 2,
        title: 'Addendum 2: Spare RTU Rebalance',
        reference: 'ADD-CRWD-118-2',
        issuedDate: '2027-02-05',
        text: `# Official Addendum 2 (ADD-CRWD-118-2)

## Section 1: Field Conduit & Enclosures
[C-1.2] (partially reverts Addendum 1 on C-1.2 regarding spare kit quantity) Spare cellular RTU telemetry kits with dual antenna whip: provide quantity 14 units for district maintenance depot. All other Addendum 1 mandates stay in force.`,
      },
      {
        id: 'add3-us-water',
        kind: 'addendum',
        addendumSeq: 3,
        title: 'Addendum 3: Accelerated Commissioning Window',
        reference: 'ADD-CRWD-118-3',
        issuedDate: '2027-02-11',
        text: `# Official Addendum 3 (ADD-CRWD-118-3)

## Section 3: Backup Runtime & Delivery
[C-3.2] (amends C-3.2) Substation commissioning schedule allows 12 weeks from notice to proceed.`,
      },
    ],
    boqCsv: `line_id,category,clause_ref,description,unit,quantity,unit_cost,unit_price,tax_percent,shipping_flag,notes
US-101,Conduit,C-1.1,"Type 316L stainless conduit 3/4-inch",foot,120,6.75,9.20,8.5,false,"Watch for 100x spool flip"
US-102,Hardware,C-1.2,"Spare cellular RTU telemetry kit",unit,10,1450.00,1920.00,8.5,false,"Chained edit Add 1 then Add 2"
US-201,Compliance,C-2.1,"UL 508A shop inspection and labeling",lot,1,0.00,0.00,0,false,"Waived in base RFP"
US-202,Cybersecurity,C-2.2,"OT firewall zoning and hardening pack",lot,1,5200.00,6950.00,0,false,"NIST SP 800-82 Rev 3 review"
US-301,Power,C-3.1,"Sealed lithium battery bank rack",lot,1,7800.00,10100.00,8.5,false,"Runtime increased 8h to 24h"
US-302,Schedule,C-3.2,"Commissioning crew mobilization",lot,1,4600.00,6100.00,0,false,"Lead time tightened in Add 3"
US-401,Freight,C-4.1,"Dedicated LTL transit and liftgate delivery",lot,1,1950.00,2550.00,0,true,"Footnote freight shift target"`,
    offlineStandardFixtures: [
      {
        code: 'NIST SP 800-82 Rev. 3',
        status: 'offline_sample_fixture',
        title: 'Synthetic offline fixture: Guide to Operational Technology (OT) Security',
        url: 'https://example.invalid/standards/nist-sp-800-82-r3',
        fetchedAt: '2027-02-11T09:00:00Z',
        snippet: 'Offline test fixture only: Rev. 3 broadens scope from ICS to OT environments and aligns Purdue zoning controls with CSF mappings.',
        snippetSha256: '00000000000000000000000000000000000000000000000000000000fixture3',
        clauseIds: ['C-2.2'],
        provider: 'fixture',
      },
    ],
  },
  {
    id: 'eu-hospital-hvac',
    shortLabel: 'EU Hospital HVAC',
    title: 'Cleanroom HVAC HEPA Filtration & Controls Upgrade',
    buyer: 'Nordfjord Municipal Hospital Trust (Fictional)',
    jurisdiction: 'EU',
    referenceCode: 'SIMAP-2027-0891-EU',
    currency: 'EUR',
    submissionWindow: 'Closes 2027-03-02 12:00 CET',
    scenarioSummary:
      'Hospital cleanroom tender covering a 12x HEPA cassette pallet unit flip, a negated BIM LOD 350 handover mandate, a sterile climate-controlled escort freight footnote, chained Addendum 1/2 overrides on spare cassette stock and bond percentage, and EN 1822-1 / ISO 14644-1 standard verification.',
    baseline: {
      id: 'base-eu-hospital',
      kind: 'baseline',
      addendumSeq: 0,
      title: 'Base RFP: Isolation Wing Air Handling Retrofit',
      reference: 'RFP-NMH-2027-H0',
      issuedDate: '2027-01-16',
      text: `# Cleanroom HVAC HEPA Filtration & Controls Upgrade (SIMAP-2027-0891-EU)

## Section 1: Filtration Media & Spares
[C-1.1] H14 low-pressure-drop HEPA filter cassettes: supply quantity 36, priced per filter cassette for sterile supply plenums.
[C-1.2] Dedicated reserve stock of H14 spare cassettes: include quantity 20 cassettes in sealed crates.

## Section 2: Digital Handover & Air Standards
[C-2.1] BIM LOD 350 digital twin handover model is optional for mechanical subcontractor closeout.
[C-2.2] Particle testing shall align with EN 1822-1:2019 filter classification and ISO 14644-1:2015 cleanroom grades.

## Section 3: Performance Security
[C-3.1] Contract performance bond shall equal 10% of awarded ex-tax price until final airflow balancing sign-off.

## Section 4: Sterile Logistics Footnotes
[FN-1] (footnote ref: C-4.1) Delivery terms are DAP hospital loading bay; internal sterile corridor transfer is handled by facilities staff.`,
    },
    addenda: [
      {
        id: 'add1-eu-hospital',
        kind: 'addendum',
        addendumSeq: 1,
        title: 'Addendum 1: Pallet Basis & Digital Twin Mandate',
        reference: 'ADD-NMH-2027-01',
        issuedDate: '2027-02-01',
        text: `# Official Addendum 1 (ADD-NMH-2027-01)

## Section 1: Filtration Media & Spares
[C-1.1] (amends C-1.1) H14 low-pressure-drop HEPA filter cassettes: supply quantity 36, priced per pallet of 12 cassettes for sterile supply plenums.
[C-1.2] (amends C-1.2) Dedicated reserve stock of H14 spare cassettes: include quantity 50 cassettes in sealed crates.

## Section 2: Digital Handover & Air Standards
[C-2.1] (amends C-2.1) BIM LOD 350 digital twin handover model is mandatory within 10 working days before handover, or approved equivalent IFC package; confirm fee scope.

## Section 3: Performance Security
[C-3.1] (amends C-3.1) Contract performance bond shall equal 15% of awarded ex-tax price until final airflow balancing sign-off.

## Section 4: Sterile Logistics Footnotes
[FN-1] (footnote ref: C-4.1) Delivery terms are DDP sterile basement vault via climate-controlled night delivery escort at contractor's expense where applicable.`,
      },
      {
        id: 'add2-eu-hospital',
        kind: 'addendum',
        addendumSeq: 2,
        title: 'Addendum 2: Spare Stock Reduction',
        reference: 'ADD-NMH-2027-02',
        issuedDate: '2027-02-14',
        text: `# Official Addendum 2 (ADD-NMH-2027-02)

## Section 1: Filtration Media & Spares
[C-1.2] (partially reverts Addendum 1 on C-1.2 regarding spare stock quantity) Dedicated reserve stock of H14 spare cassettes: include quantity 30 cassettes in sealed crates. The 15% performance bond in C-3.1 remains mandatory.`,
      },
    ],
    boqCsv: `line_id,category,clause_ref,description,unit,quantity,unit_cost,unit_price,vat_percent,shipping_flag,notes
HOSP-101,Filtration,C-1.1,"HEPA H14 low-drop filter cassette",cassette,36,245.00,320.00,20,false,"12x pallet unit flip in Add 1"
HOSP-102,Spares,C-1.2,"Spare HEPA H14 reserve cassette",cassette,20,245.00,315.00,20,false,"Chained edit 20 to 50 to 30"
HOSP-201,Digital,C-2.1,"BIM LOD 350 handover model production",lot,1,0.00,0.00,20,false,"Optional in base RFP; unpriced mandate"
HOSP-202,Testing,C-2.2,"Cleanroom DOP and ISO particle validation",lot,1,3900.00,5100.00,20,false,"Standard verification pending"
HOSP-301,Bond,C-3.1,"Bank performance bond financing fee",lot,1,2800.00,3400.00,0,false,"Bond raised 10% to 15%"
HOSP-401,Logistics,C-4.1,"Sterile conditioned delivery and handling",lot,1,3200.00,4200.00,20,true,"Footnote sterile escort clause"`,
    offlineStandardFixtures: [
      {
        code: 'EN 1822-1:2019',
        status: 'offline_sample_fixture',
        title: 'Synthetic offline fixture: High efficiency air filters (EPA, HEPA and ULPA)',
        url: 'https://example.invalid/standards/en-1822-1-2019',
        fetchedAt: '2027-02-14T11:30:00Z',
        snippet: 'Offline test fixture only: Defines MPPS efficiency thresholds for H14 cassettes and individual leak-scan test certificate requirements.',
        snippetSha256: '00000000000000000000000000000000000000000000000000000000fixture4',
        clauseIds: ['C-2.2'],
        provider: 'fixture',
      },
      {
        code: 'ISO 14644-1:2015',
        status: 'offline_sample_fixture',
        title: 'Synthetic offline fixture: Cleanrooms and associated controlled environments',
        url: 'https://example.invalid/standards/iso-14644-1-2015',
        fetchedAt: '2027-02-14T11:30:00Z',
        snippet: 'Offline test fixture only: Updated sampling location table for airborne particle concentration classification.',
        snippetSha256: '00000000000000000000000000000000000000000000000000000000fixture5',
        clauseIds: ['C-2.2'],
        provider: 'fixture',
      },
    ],
  },
  {
    id: 'es-municipal-energy-retrofit',
    shortLabel: 'ES/EN Licitación',
    title: 'Licitación Pública: Rehabilitación Energética Municipal / Municipal Energy Retrofit',
    buyer: 'Ayuntamiento de Alborada del Mar (Ficticio / Fictional)',
    jurisdiction: 'EU',
    referenceCode: 'LIC-ALB-2027-0284-ES',
    currency: 'EUR',
    submissionWindow: 'Cierre / Closes 2027-03-18 13:00 CET',
    scenarioSummary:
      'Bilingual Spanish/English municipal energy-retrofit tender (Licitación Pública) using semicolon-delimited Spanish CSV decimals and EUR formatting. Includes a 10x LED luminaire box unit flip (por unidad to por caja de 10 unidades), a chained Addendum 2 partial revert on hybrid heat-pump units (8 to 12 to 10), an ISO 50001 negated mandate with €4.800,00 fee, EN 12464-1 / UNE-EN 13201-2 standard updates, bond increase (5% to 10%), accelerated 14-week schedule, and a crane/night-delivery freight footnote.',
    baseline: {
      id: 'base-es-municipal',
      kind: 'baseline',
      addendumSeq: 0,
      title: 'Pliego Base / Base RFP: Eficiencia Energética Edificios y Alumbrado',
      reference: 'PLIEGO-ALB-2027-00',
      issuedDate: '2027-01-20',
      text: `# Licitación Pública: Rehabilitación Energética Municipal (LIC-ALB-2027-0284-ES)

## Sección 1: Alumbrado LED y Aerotermia / LED Lighting & Heat Pumps
[C-1.1] Luminarias LED viales 90W IP66 (roadway LED luminaires): cantidad 180, precio por unidad para sustitución en viales urbanos del distrito norte.
[C-1.2] Unidades aerotérmicas híbridas 45kW (hybrid heat-pump units): suministro de cantidad 8 unidades con colectores hidráulicos y válvula de equilibrado.

## Sección 2: Auditoría Energética y Normativa / Audit & Standards
[C-2.1] La certificación y auditoría energética externa ISO 50001 es opcional para pymes licitadoras del presente contrato.
[C-2.2] Los estudios lumínicos y ensayos cumplirán con EN 12464-1:2011 para interiores y UNE-EN 13201-2:2016 para alumbrado exterior.

## Sección 3: Garantías y Plazos / Performance Security & Schedule
[C-3.1] La fianza de ejecución del contrato será del 5% del importe adjudicado sin IVA, con garantía de equipos de 24 meses.
[C-3.2] El plazo de puesta en marcha e integración BMS será de 20 semanas desde el acta de replanteo.

## Sección 4: Logística Municipal / Delivery Footnotes
[FN-1] (nota al pie ref: C-4.1) Condiciones de entrega DAP Almacén Municipal Alborada; la descarga interior corresponde a la brigada municipal.`,
    },
    addenda: [
      {
        id: 'add1-es-municipal',
        kind: 'addendum',
        addendumSeq: 1,
        title: 'Adenda 1 / Addendum 1: Enmiendas Técnicas y Logísticas',
        reference: 'ADENDA-ALB-2027-01',
        issuedDate: '2027-02-08',
        text: `# Adenda Oficial 1 / Official Addendum 1 (ADENDA-ALB-2027-01)

## Sección 1: Alumbrado LED y Aerotermia / LED Lighting & Heat Pumps
[C-1.1] (modifica C-1.1) Luminarias LED viales 90W IP66 (roadway LED luminaires): cantidad 180, precio por caja de 10 unidades para sustitución en viales urbanos del distrito norte. Confirmar embalaje antes del envío.
[C-1.2] (modifica C-1.2) Unidades aerotérmicas híbridas 45kW (hybrid heat-pump units): suministro de cantidad 12 unidades con colectores hidráulicos y válvula de equilibrado.

## Sección 2: Auditoría Energética y Normativa / Audit & Standards
[C-2.1] (modifica C-2.1) La certificación y auditoría energética externa ISO 50001 es obligatoria en un plazo de 21 días naturales tras la adjudicación; incluir cuota fija de 4.800,00 €.
[C-2.2] (modifica C-2.2) Los estudios lumínicos y ensayos cumplirán con EN 12464-1:2021 para interiores y UNE-EN 13201-2:2016 para alumbrado exterior.

## Sección 3: Garantías y Plazos / Performance Security & Schedule
[C-3.1] (modifica C-3.1) La fianza de ejecución del contrato será del 10% del importe adjudicado sin IVA, con garantía de equipos de 60 meses.
[C-3.2] (modifica C-3.2) El plazo de puesta en marcha e integración BMS será de 14 semanas desde el acta de replanteo.

## Sección 4: Logística Municipal / Delivery Footnotes
[FN-1] (nota al pie ref: C-4.1) Condiciones de entrega DDP Entrega en Obra con descarga con grúa y entrega nocturna a cargo del contratista según indicaciones de la dirección facultativa.`,
      },
      {
        id: 'add2-es-municipal',
        kind: 'addendum',
        addendumSeq: 2,
        title: 'Adenda 2 / Addendum 2: Reversión Parcial en Aerotermia',
        reference: 'ADENDA-ALB-2027-02',
        issuedDate: '2027-02-22',
        text: `# Adenda Oficial 2 / Official Addendum 2 (ADENDA-ALB-2027-02)

## Sección 1: Alumbrado LED y Aerotermia / LED Lighting & Heat Pumps
[C-1.2] (revierte parcialmente Adenda 1 en C-1.2 respecto a cantidad) Unidades aerotérmicas híbridas 45kW (hybrid heat-pump units): suministro de cantidad 10 unidades con colectores hidráulicos y válvula de equilibrado. La fianza del 10% de C-3.1 sigue vigente.`,
      },
    ],
    boqCsv: `line_id;categoria;clausula;descripcion;unidad;cantidad;coste_unitario;precio_unitario;iva;transporte;notas
LIC-101;Alumbrado;C-1.1;"Luminaria LED vial 90W IP66";unidad;180;185,00;245,00;21;false;"Base por unidad; giro 10x a caja en Adenda 1"
LIC-102;Aerotermia;C-1.2;"Unidad aerotérmica híbrida 45kW";unidad;8;11.200,00;14.500,00;21;false;"Cadena Adenda 1 (12) y Adenda 2 (10)"
LIC-201;Cumplimiento;C-2.1;"Auditoría energética externa ISO 50001";lote;1;0,00;0,00;21;false;"Opcional en pliego base; 4.800,00 € en Adenda 1"
LIC-202;Ensayos;C-2.2;"Estudio lumínico EN 12464-1 / UNE-EN 13201-2";lote;1;3.400,00;4.500,00;21;false;"Revisión normativa pendiente"
LIC-301;Garantías;C-3.1;"Aval bancario y garantía ampliada";lote;1;2.150,00;2.800,00;0;false;"Fianza del 5% al 10% y 60 meses"
LIC-302;Plazos;C-3.2;"Puesta en marcha e integración BMS";lote;1;5.800,00;7.600,00;21;false;"Reducción de plazo de 20 a 14 semanas"
LIC-401;Logística;C-4.1;"Transporte, grúa y descarga municipal";lote;1;4.600,00;5.900,00;21;true;"Nota al pie con entrega nocturna y grúa"`,
    offlineStandardFixtures: [
      {
        code: 'EN 12464-1:2021',
        status: 'offline_sample_fixture',
        title: 'Synthetic offline fixture: Light and lighting of indoor work places (2021 edition)',
        url: 'https://example.invalid/standards/en-12464-1-2021',
        fetchedAt: '2027-02-22T10:00:00Z',
        snippet: 'Offline test fixture only: 2021 edition updates illuminance tables, glare limits, and visual task maintenance factor guidance.',
        snippetSha256: '00000000000000000000000000000000000000000000000000000000fixture6',
        clauseIds: ['C-2.2'],
        provider: 'fixture',
      },
      {
        code: 'UNE-EN 13201-2:2016',
        status: 'offline_sample_fixture',
        title: 'Synthetic offline fixture: Road lighting performance requirements (Spanish adoption)',
        url: 'https://example.invalid/standards/une-en-13201-2-2016',
        fetchedAt: '2027-02-22T10:00:00Z',
        snippet: 'Offline test fixture only: Specifies M/C/P roadway lighting classes and uniformity metrics referenced in Spanish municipal tenders.',
        snippetSha256: '00000000000000000000000000000000000000000000000000000000fixture7',
        clauseIds: ['C-2.2'],
        provider: 'fixture',
      },
    ],
  },
];

export function getCaseById(caseId: string): TenderCaseDefinition {
  return TENDER_CASES.find((c) => c.id === caseId) ?? TENDER_CASES[0]!;
}
