import React from 'react';

interface DocumentFacsimileProps {
  templateId?: string;
  pageTitle: string;
  filingDate: string;
}

/**
 * High-fidelity procedural corporate filing renderer for Showcase Mode.
 * Renders realistic scanned regulatory filings (serif headers, tabular schedules,
 * rubber stamps, toner speckle, footnotes) aligned to normalized [0..1] bbox coordinates.
 * When Codex's live backend returns page.image_url, EvidenceViewer renders the real PNG instead.
 */
export const DocumentFacsimile: React.FC<DocumentFacsimileProps> = ({
  templateId,
  pageTitle,
  filingDate,
}) => {
  if (templateId === 'meridian_cap_p4') {
    return (
      <svg viewBox="0 0 800 1040" className="w-full h-full block select-none" aria-label={pageTitle}>
        <defs>
          <filter id="scanGrain">
            <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" result="noise" />
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer>
              <feFuncA type="linear" slope="0.045" />
            </feComponentTransfer>
            <feComposite in2="SourceGraphic" operator="over" />
          </filter>
        </defs>
        <rect width="800" height="1040" fill="#fbfaf5" />
        {/* Subtle scanner feed edge shadow */}
        <rect x="0" y="0" width="14" height="1040" fill="#0f172a" opacity="0.035" />
        <line x1="60" y1="145" x2="740" y2="145" stroke="#1e293b" strokeWidth="2" />
        <line x1="60" y1="150" x2="740" y2="150" stroke="#1e293b" strokeWidth="0.6" />

        {/* Filing Header */}
        <text x="64" y="84" fontFamily="Newsreader, Georgia, serif" fontSize="22" fontWeight="600" fill="#0f172a">
          MERIDIAN GLOBAL LOGISTICS HOLDINGS LLC
        </text>
        <text x="64" y="109" fontFamily="IBM Plex Mono, monospace" fontSize="11.5" fill="#475569">
          DELAWARE FILE NO. DE-7721904 · RESTATED SCHEDULE A — CAPITALIZATION LEDGER
        </text>
        <text x="64" y="130" fontFamily="IBM Plex Mono, monospace" fontSize="11" fill="#64748b">
          AS OF JUNE 18, 2024 · PAGE 4 OF 6 (SCANNED ARCHIVE COPY — 150 DPI)
        </text>

        {/* Registry Stamp Top Right */}
        <g transform="translate(570, 56) rotate(-5)" opacity="0.72">
          <rect x="0" y="0" width="166" height="58" rx="3" fill="none" stroke="#991b1b" strokeWidth="2" />
          <text x="83" y="23" textAnchor="middle" fontFamily="IBM Plex Mono, monospace" fontSize="11" fontWeight="600" fill="#991b1b">
            FILED · SEC. OF STATE
          </text>
          <text x="83" y="42" textAnchor="middle" fontFamily="IBM Plex Mono, monospace" fontSize="10" fill="#991b1b">
            JUN 18 2024 · DE
          </text>
        </g>

        <text x="64" y="195" fontFamily="Newsreader, Georgia, serif" fontSize="14.5" fill="#1e293b">
          Pursuant to Section 4.2 of the Amended Operating Agreement, the Members holding Issued &amp;
        </text>
        <text x="64" y="217" fontFamily="Newsreader, Georgia, serif" fontSize="14.5" fill="#1e293b">
          Outstanding Membership Units as of the Effective Date are recorded in the schedule below:
        </text>

        {/* Table Header */}
        <rect x="64" y="285" width="664" height="38" fill="#eef1f5" stroke="#334155" strokeWidth="1" />
        <text x="78" y="309" fontFamily="IBM Plex Mono, monospace" fontSize="11.5" fontWeight="600" fill="#0f172a">
          MEMBER / SHAREHOLDER ENTITY
        </text>
        <text x="415" y="309" fontFamily="IBM Plex Mono, monospace" fontSize="11.5" fontWeight="600" fill="#0f172a">
          JURISDICTION / ID
        </text>
        <text x="560" y="309" fontFamily="IBM Plex Mono, monospace" fontSize="11.5" fontWeight="600" fill="#0f172a">
          CLASS
        </text>
        <text x="714" y="309" textAnchor="end" fontFamily="IBM Plex Mono, monospace" fontSize="11.5" fontWeight="600" fill="#0f172a">
          OWNERSHIP %
        </text>

        {/* Table Rows aligned precisely to bboxes */}
        {[
          { y: 356, name: 'Northstar HoldCo Ltd', jur: 'Cayman #CR-41908', cls: 'Class A', pct: '30.00%' },
          { y: 434, name: 'Marcus Sterling (Managing Member)', jur: 'Delaware, USA', cls: 'Class A', pct: '22.50%' },
          { y: 512, name: 'James Chen', jur: 'Wilmington, DE', cls: 'Class A', pct: '12.50%' },
          { y: 590, name: 'Pacific Maritime Partners LP', jur: 'Singapore LP', cls: 'Class B', pct: '9.50%' },
          { y: 672, name: 'David K. Okafor', jur: 'London, UK', cls: 'Class B', pct: '3.50%', stamped: true },
        ].map((row, idx) => (
          <g key={row.name}>
            <rect
              x="64"
              y={row.y - 2}
              width="664"
              height="68"
              fill={idx % 2 === 1 ? '#f5f6f8' : 'transparent'}
              stroke="#cbd5e1"
              strokeWidth="0.8"
            />
            <text x="78" y={row.y + 38} fontFamily="Newsreader, Georgia, serif" fontSize="16" fill="#0f172a">
              {row.name}
            </text>
            <text x="415" y={row.y + 37} fontFamily="IBM Plex Mono, monospace" fontSize="12" fill="#334155">
              {row.jur}
            </text>
            <text x="560" y={row.y + 37} fontFamily="IBM Plex Mono, monospace" fontSize="12" fill="#334155">
              {row.cls}
            </text>
            <text
              x="714"
              y={row.y + 38}
              textAnchor="end"
              fontFamily="IBM Plex Mono, monospace"
              fontSize="16"
              fontWeight="600"
              fill="#0f172a"
              opacity={row.stamped ? 0.82 : 1}
            >
              {row.pct}
            </text>
          </g>
        ))}

        {/* Realistic Red Stamp & Toner Speckle Partially Occluding "3.50%" */}
        <g transform="translate(612, 675) rotate(-14)" opacity="0.52">
          <ellipse cx="46" cy="24" rx="52" ry="22" fill="none" stroke="#b91c1c" strokeWidth="2.4" strokeDasharray="6 2" />
          <text x="46" y="21" textAnchor="middle" fontFamily="IBM Plex Mono, monospace" fontSize="8.5" fontWeight="700" fill="#b91c1c">
            RECEIVED COPY
          </text>
          <text x="46" y="33" textAnchor="middle" fontFamily="IBM Plex Mono, monospace" fontSize="7.5" fill="#b91c1c">
            COMPLIANCE DESK
          </text>
          {/* Ink smudge across left side of "3" making low-DPI OCR confuse it with "8" */}
          <path d="M 38 14 C 33 21, 34 31, 40 34" stroke="#991b1b" strokeWidth="2.2" fill="none" opacity="0.7" />
        </g>

        {/* Continuation Footer */}
        <text x="64" y="795" fontFamily="IBM Plex Mono, monospace" fontSize="12" fill="#475569">
          [Table continues on Page 5 — See Schedule A (Cont.) for Trust Units &amp; Explanatory Footnotes]
        </text>
        <line x1="64" y1="955" x2="732" y2="955" stroke="#cbd5e1" strokeWidth="1" />
        <text x="64" y="982" fontFamily="IBM Plex Mono, monospace" fontSize="10.5" fill="#64748b">
          CONFIDENTIAL CORPORATE FILING · SHA-256: a94f3c1e... · PAGE 4 OF 6
        </text>
        <rect width="800" height="1040" fill="transparent" filter="url(#scanGrain)" pointerEvents="none" />
      </svg>
    );
  }

  if (templateId === 'meridian_cap_p5') {
    return (
      <svg viewBox="0 0 800 1040" className="w-full h-full block select-none" aria-label={pageTitle}>
        <rect width="800" height="1040" fill="#fbfaf5" />
        <text x="64" y="84" fontFamily="Newsreader, Georgia, serif" fontSize="20" fontWeight="600" fill="#0f172a">
          SCHEDULE A (CONTINUED) &amp; EXHIBIT B — HOLDING REGISTER
        </text>
        <text x="64" y="109" fontFamily="IBM Plex Mono, monospace" fontSize="11.5" fill="#64748b">
          MERIDIAN GLOBAL LOGISTICS HOLDINGS LLC · JUNE 18, 2024 · PAGE 5 OF 6
        </text>
        <line x1="64" y1="128" x2="736" y2="128" stroke="#1e293b" strokeWidth="1.5" />

        {/* Continuation Table Header */}
        <rect x="64" y="210" width="664" height="36" fill="#eef1f5" stroke="#334155" strokeWidth="1" />
        <text x="78" y="233" fontFamily="IBM Plex Mono, monospace" fontSize="11" fontWeight="600" fill="#0f172a">
          MEMBER ENTITY (CONT. FROM PAGE 4)
        </text>
        <text x="470" y="233" fontFamily="IBM Plex Mono, monospace" fontSize="11" fontWeight="600" fill="#0f172a">
          CLASS
        </text>
        <text x="714" y="233" textAnchor="end" fontFamily="IBM Plex Mono, monospace" fontSize="11" fontWeight="600" fill="#0f172a">
          OWNERSHIP %
        </text>

        {/* Apex Trust Row */}
        <rect x="64" y="260" width="664" height="72" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" />
        <text x="78" y="301" fontFamily="Newsreader, Georgia, serif" fontSize="16.5" fill="#0f172a">
          Apex Family Trust (2)
        </text>
        <text x="470" y="300" fontFamily="IBM Plex Mono, monospace" fontSize="12.5" fill="#334155">
          Class B Units
        </text>
        <text x="714" y="301" textAnchor="end" fontFamily="IBM Plex Mono, monospace" fontSize="16" fontWeight="600" fill="#0f172a">
          8.00%
        </text>

        {/* Exhibit B - Northstar */}
        <text x="64" y="410" fontFamily="IBM Plex Mono, monospace" fontSize="12.5" fontWeight="600" fill="#1e293b">
          EXHIBIT B — CAYMAN MEMBER REGISTER: NORTHSTAR HOLDCO LTD (#CR-41908)
        </text>
        <rect x="64" y="446" width="664" height="84" fill="#f8fafc" stroke="#94a3b8" strokeWidth="1" />
        <text x="80" y="481" fontFamily="Newsreader, Georgia, serif" fontSize="16" fill="#0f172a">
          1. Elena Vance (Natural Person, US Citizen) — Ordinary Voting Shares:
        </text>
        <text x="714" y="481" textAnchor="end" fontFamily="IBM Plex Mono, monospace" fontSize="16" fontWeight="600" fill="#0f172a">
          60.00%
        </text>
        <text x="80" y="512" fontFamily="Newsreader, Georgia, serif" fontSize="14.5" fill="#475569">
          2. Minority Institutional Co-Investors (8 LPs, none exceeding 8.5%):
        </text>
        <text x="714" y="512" textAnchor="end" fontFamily="IBM Plex Mono, monospace" fontSize="14" fill="#475569">
          40.00%
        </text>

        {/* Footnotes Section */}
        <line x1="64" y1="670" x2="310" y2="670" stroke="#475569" strokeWidth="1" />
        <text x="64" y="695" fontFamily="IBM Plex Mono, monospace" fontSize="11.5" fontWeight="600" fill="#334155">
          EXPLANATORY FOOTNOTES TO SCHEDULE A:
        </text>
        <text x="64" y="732" fontFamily="Newsreader, Georgia, serif" fontSize="15.5" fill="#0f172a">
          (2) Units registered under Apex Family Trust (Nevada Statutory Trust) are held for the sole
        </text>
        <text x="88" y="758" fontFamily="Newsreader, Georgia, serif" fontSize="15.5" fill="#0f172a">
          benefit of Elena Vance as sole grantor and 100.00% revocable beneficiary.
        </text>
        <text x="64" y="795" fontFamily="Newsreader, Georgia, serif" fontSize="14" fill="#64748b">
          (3) Remaining 14.00% Class A tranche pending assignment under Share Transfer Amendment.
        </text>
      </svg>
    );
  }

  if (templateId === 'meridian_amend_p2') {
    return (
      <svg viewBox="0 0 800 1040" className="w-full h-full block select-none" aria-label={pageTitle}>
        <rect width="800" height="1040" fill="#fbfaf5" />
        <text x="64" y="88" fontFamily="Newsreader, Georgia, serif" fontSize="22" fontWeight="600" fill="#0f172a">
          SECOND AMENDMENT &amp; UNIT TRANSFER LEDGER
        </text>
        <text x="64" y="114" fontFamily="IBM Plex Mono, monospace" fontSize="11.5" fill="#64748b">
          EFFECTIVE DATE: SEPTEMBER 2, 2024 · MERIDIAN GLOBAL LOGISTICS HOLDINGS LLC
        </text>
        <line x1="64" y1="136" x2="736" y2="136" stroke="#1e293b" strokeWidth="1.8" />

        {/* Superseding Clause */}
        <rect x="64" y="255" width="664" height="110" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1" />
        <text x="80" y="290" fontFamily="IBM Plex Mono, monospace" fontSize="12" fontWeight="600" fill="#0f172a">
          SECTION 2.1 — SUPERSEDING EFFECT OF RESTATED SCHEDULE
        </text>
        <text x="80" y="320" fontFamily="Newsreader, Georgia, serif" fontSize="15.5" fill="#1e293b">
          This Amendment and the June 18, 2024 Restated Schedule A hereby supersede and replace in
        </text>
        <text x="80" y="344" fontFamily="Newsreader, Georgia, serif" fontSize="15.5" fill="#1e293b">
          its entirety the Initial Organizational Schedule dated March 14, 2021.
        </text>

        {/* J. Chen Transfer */}
        <text x="64" y="438" fontFamily="IBM Plex Mono, monospace" fontSize="12" fontWeight="600" fill="#0f172a">
          SECTION 3.4 — COMPLETED CLASS A UNIT ASSIGNMENT
        </text>
        <rect x="64" y="468" width="664" height="96" fill="#fffdf7" stroke="#d97706" strokeWidth="1.2" />
        <text x="80" y="502" fontFamily="Newsreader, Georgia, serif" fontSize="16.5" fill="#0f172a">
          Transferee: J. Chen (Cayman Islands Registry Ref. #8821)
        </text>
        <text x="80" y="532" fontFamily="IBM Plex Mono, monospace" fontSize="12.5" fill="#475569">
          Class A Units Assigned: 14.00% · DOB / Residential Address: [NOT PROVIDED IN FILING]
        </text>
        <text x="712" y="504" textAnchor="end" fontFamily="IBM Plex Mono, monospace" fontSize="17" fontWeight="700" fill="#0f172a">
          14.00%
        </text>

        <text x="64" y="655" fontFamily="Newsreader, Georgia, serif" fontSize="14.5" fontStyle="italic" fill="#475569">
          Executed by Managing Member Marcus Sterling on behalf of Meridian Global Logistics Holdings LLC.
        </text>
      </svg>
    );
  }

  if (templateId === 'meridian_2021_p1') {
    return (
      <svg viewBox="0 0 800 1040" className="w-full h-full block select-none" aria-label={pageTitle}>
        <rect width="800" height="1040" fill="#f7f5ee" />
        <text x="64" y="90" fontFamily="Newsreader, Georgia, serif" fontSize="22" fontWeight="600" fill="#334155">
          ARTICLES OF INCORPORATION — INITIAL SCHEDULE (2021)
        </text>
        <text x="64" y="116" fontFamily="IBM Plex Mono, monospace" fontSize="11.5" fill="#64748b">
          FILED MARCH 14, 2021 · ARCHIVED RECORD
        </text>
        <g transform="translate(215, 420) rotate(-22)" opacity="0.22">
          <rect x="0" y="0" width="380" height="96" rx="8" fill="none" stroke="#475569" strokeWidth="6" />
          <text x="190" y="62" textAnchor="middle" fontFamily="IBM Plex Mono, monospace" fontSize="42" fontWeight="700" fill="#475569">
            SUPERSEDED
          </text>
        </g>
        <rect x="64" y="370" width="664" height="260" fill="none" stroke="#94a3b8" strokeWidth="1.2" />
        <text x="84" y="430" fontFamily="Newsreader, Georgia, serif" fontSize="17" fill="#334155">
          Marcus Sterling — Initial Founding Units ................................. 45.00%
        </text>
        <text x="84" y="495" fontFamily="Newsreader, Georgia, serif" fontSize="17" fill="#334155">
          Northstar HoldCo Ltd — Initial Sponsor Units ............................ 35.00%
        </text>
        <text x="84" y="560" fontFamily="Newsreader, Georgia, serif" fontSize="17" fill="#334155">
          Pacific Maritime Partners LP — Seed Units ............................... 20.00%
        </text>
      </svg>
    );
  }

  if (templateId === 'helios_p1' || templateId === 'helios_p2') {
    const isP1 = templateId === 'helios_p1';
    return (
      <svg viewBox="0 0 800 1040" className="w-full h-full block select-none" aria-label={pageTitle}>
        <rect width="800" height="1040" fill="#fbfaf6" />
        <text x="64" y="88" fontFamily="Newsreader, Georgia, serif" fontSize="22" fontWeight="600" fill="#0f172a">
          HELIOS SEMICONDUCTOR VENTURES INC.
        </text>
        <text x="64" y="114" fontFamily="IBM Plex Mono, monospace" fontSize="11.5" fill="#475569">
          {isP1
            ? 'SERIES B OWNERSHIP & CROSS-HOLDING REGISTER · AUGUST 11, 2024 · PAGE 1 OF 2'
            : 'ULTIMATE SHAREHOLDER REGISTERS (ALPHA & BETA HOLDCO) · PAGE 2 OF 2'}
        </text>
        <line x1="64" y1="138" x2="736" y2="138" stroke="#0f172a" strokeWidth="1.6" />

        {isP1 ? (
          <>
            <rect x="64" y="280" width="664" height="215" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" />
            <text x="84" y="316" fontFamily="IBM Plex Mono, monospace" fontSize="12" fontWeight="600" fill="#0f172a">
              PART I — OPERATING ENTITY DIRECT SHAREHOLDERS (TOTAL = 100.00%)
            </text>
            <text x="84" y="362" fontFamily="Newsreader, Georgia, serif" fontSize="16.5" fill="#0f172a">
              Helios Alpha Holdings Ltd (BVI) ................................................. 40.00%
            </text>
            <text x="84" y="408" fontFamily="Newsreader, Georgia, serif" fontSize="16.5" fill="#0f172a">
              Helios Beta Capital Ltd (Singapore) ............................................. 35.00%
            </text>
            <text x="84" y="454" fontFamily="Newsreader, Georgia, serif" fontSize="16.5" fill="#0f172a">
              Vanguard Ridge Ventures IV LP (Delaware) ........................................ 25.00%
            </text>

            <rect x="64" y="582" width="664" height="215" fill="#f8fafc" stroke="#1d4ed8" strokeWidth="1.2" />
            <text x="84" y="618" fontFamily="IBM Plex Mono, monospace" fontSize="12" fontWeight="600" fill="#1e3a8a">
              PART II — RECIPROCAL CROSS-SHAREHOLDING COVENANT (CIRCULAR LOOP)
            </text>
            <text x="84" y="666" fontFamily="Newsreader, Georgia, serif" fontSize="16" fill="#0f172a">
              • Helios Alpha Holdings Ltd holds 20.00% voting equity of Helios Beta Capital Ltd.
            </text>
            <text x="84" y="712" fontFamily="Newsreader, Georgia, serif" fontSize="16" fill="#0f172a">
              • Helios Beta Capital Ltd holds 10.00% voting equity of Helios Alpha Holdings Ltd.
            </text>
            <text x="84" y="758" fontFamily="IBM Plex Mono, monospace" fontSize="12" fill="#475569">
              Requires analytical Leontief propagation E = D(I - M)^(-1) for UBO calculation.
            </text>
          </>
        ) : (
          <>
            <rect x="64" y="300" width="664" height="165" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" />
            <text x="84" y="340" fontFamily="IBM Plex Mono, monospace" fontSize="12" fontWeight="600" fill="#0f172a">
              BENEFICIAL HOLDER 1 — DR. WEI-CHUN LIN (FOUNDER &amp; CHAIRMAN)
            </text>
            <text x="84" y="385" fontFamily="Newsreader, Georgia, serif" fontSize="16.5" fill="#0f172a">
              • Helios Alpha Holdings Ltd: 65.00% Common Voting Shares
            </text>
            <text x="84" y="425" fontFamily="Newsreader, Georgia, serif" fontSize="16.5" fill="#0f172a">
              • Helios Beta Capital Ltd:   15.00% Common Voting Shares
            </text>

            <rect x="64" y="540" width="664" height="165" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" />
            <text x="84" y="580" fontFamily="IBM Plex Mono, monospace" fontSize="12" fontWeight="600" fill="#0f172a">
              BENEFICIAL HOLDER 2 — KENJI SATO (DIRECTOR)
            </text>
            <text x="84" y="625" fontFamily="Newsreader, Georgia, serif" fontSize="16.5" fill="#0f172a">
              • Helios Alpha Holdings Ltd: 25.00% Common Voting Shares
            </text>
            <text x="84" y="665" fontFamily="Newsreader, Georgia, serif" fontSize="16.5" fill="#0f172a">
              • Helios Beta Capital Ltd:   65.00% Common Voting Shares
            </text>
          </>
        )}
      </svg>
    );
  }

  // Crestview UK Companies House Faxed Scan
  return (
    <svg viewBox="0 0 800 1040" className="w-full h-full block select-none" aria-label={pageTitle}>
      <rect width="800" height="1040" fill="#f9f8f3" />
      <text x="64" y="86" fontFamily="IBM Plex Mono, monospace" fontSize="13" fontWeight="700" fill="#0f172a">
        COMPANIES HOUSE (UK) · CONFIRMATION STATEMENT CS01 · OC441902
      </text>
      <text x="64" y="114" fontFamily="Newsreader, Georgia, serif" fontSize="22" fontWeight="600" fill="#0f172a">
        CRESTVIEW CAPITAL PARTNERS LP
      </text>
      <text x="64" y="138" fontFamily="IBM Plex Mono, monospace" fontSize="11" fill="#64748b">
        FILING DATE: {filingDate} · THERMAL FAX ARCHIVE COPY
      </text>
      <line x1="64" y1="154" x2="736" y2="154" stroke="#0f172a" strokeWidth="1.5" />

      <rect x="64" y="250" width="664" height="110" fill="#eff6ff" stroke="#93c5fd" strokeWidth="1" />
      <text x="82" y="284" fontFamily="IBM Plex Mono, monospace" fontSize="12" fontWeight="600" fill="#1e3a8a">
        STATEMENT OF CAPITAL (AUTHORIZED VS ISSUED DENOMINATOR)
      </text>
      <text x="82" y="314" fontFamily="IBM Plex Mono, monospace" fontSize="13" fill="#0f172a">
        Authorized Share Capital: 10,000,000 Ordinary | Issued &amp; Outstanding: 2,000,000
      </text>
      <text x="82" y="340" fontFamily="Newsreader, Georgia, serif" fontSize="14" fill="#334155">
        Footnote (1): 360,000 shares (18.00% of Issued) reserved for Unallocated ESOP Pool.
      </text>

      {[
        { y: 425, name: 'Claire Ashford (Managing Partner)', shares: '840,000 sh', pct: '42.00% Issued', blurred: false },
        { y: 520, name: 'Robert H. Patel', shares: '640,000 sh', pct: '32.00% Issued', blurred: false },
        { y: 615, name: 'Thames Nominees Ltd', shares: '160,000 sh', pct: '8.00%?', blurred: true },
      ].map((r) => (
        <g key={r.name}>
          <rect x="64" y={r.y} width="664" height="78" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" />
          <text x="82" y={r.y + 46} fontFamily="Newsreader, Georgia, serif" fontSize="16.5" fill="#0f172a">
            {r.name}
          </text>
          <text
            x="530"
            y={r.y + 46}
            fontFamily="IBM Plex Mono, monospace"
            fontSize="15"
            fontWeight="600"
            fill="#0f172a"
            opacity={r.blurred ? 0.48 : 1}
          >
            {r.shares}
          </text>
          <text
            x="712"
            y={r.y + 46}
            textAnchor="end"
            fontFamily="IBM Plex Mono, monospace"
            fontSize="14.5"
            fontWeight="600"
            fill={r.blurred ? '#b45309' : '#0f172a'}
            opacity={r.blurred ? 0.65 : 1}
          >
            {r.pct}
          </text>
          {r.blurred && (
            <g opacity="0.5">
              <ellipse cx="552" cy={r.y + 41} rx="11" ry="8" fill="#475569" opacity="0.35" />
              <line x1="520" y1={r.y + 39} x2="718" y2={r.y + 43} stroke="#64748b" strokeWidth="1.5" strokeDasharray="3 3" />
            </g>
          )}
        </g>
      ))}
    </svg>
  );
};
