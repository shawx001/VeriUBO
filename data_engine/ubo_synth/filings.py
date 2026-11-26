"""Authored source schedules, independent of the extracted ownership percentages.

Each entry is (edge ID, registered holder or clause, register detail, numeric cell).
The first row in each section keeps the showcase's anchor ID for trace navigation.
"""

SCHEDULES = {
    "bb_m_northstar": [
        ("e_northstar_target", "Northstar HoldCo Ltd", "Cayman register CR-41908 / Class A units", "30.00%"),
    ],
    "bb_m_marcus": [
        ("e_marcus_target", "Marcus Sterling", "Managing member / Class A units", "22.50%"),
    ],
    "bb_m_james_chen": [
        ("e_james_chen_target", "James Chen", "Wilmington, Delaware / Class A units", "12.50%"),
    ],
    "bb_m_pacific": [
        ("e_pacific_target", "Pacific Maritime Partners LP", "Singapore / Class B units", "9.50%"),
    ],
    "bb_m_okafor_zoom": [
        ("e_okafor_target", "David K. Okafor", "Class B units", "3.50%"),
    ],
    "bb_m_apex_row": [
        ("e_apex_target", "Apex Family Trust", "Class B units / see footnote (2)", "8.00%"),
    ],
    "bb_m_northstar_reg": [
        ("e_elena_northstar", "Elena Vance", "Northstar HoldCo Ltd. Other holders omitted from extract: 40.00%", "60.00%"),
    ],
    "bb_m_footnote2": [
        ("e_elena_apex", "Elena Vance", "(2) Sole grantor and beneficiary of Apex Family Trust", "100.00%"),
    ],
    "bb_m_supersede": [
        (None, "Section 2.1 / Superseding instrument", "This amendment supersedes the initial capital schedule dated 2021-03-14.", ""),
    ],
    "bb_m_j_chen": [
        ("e_j_chen_target", "J. Chen", "Transferee / Cayman registry 8821 / Class B units", "14.00%"),
    ],
    "bb_m_2021_table": [
        ("e_old_marcus", "Marcus Sterling", "Original member / initial units", "45.00%"),
        ("e_old_northstar", "Northstar HoldCo Ltd", "Original member / initial units", "35.00%"),
        ("e_old_pacific", "Pacific Maritime Partners LP", "Original member / initial units", "20.00%"),
    ],
    "bb_h_opco": [
        ("he_alpha_target", "Helios Alpha Holdings Ltd", "Helios Semiconductor Ventures Inc. / Series B", "40.00%"),
        ("he_beta_target", "Helios Beta Capital Ltd", "Helios Semiconductor Ventures Inc. / Series B", "35.00%"),
        ("he_vanguard_target", "Vanguard Ridge Ventures IV", "Helios Semiconductor Ventures Inc. / Series B preferred", "25.00%"),
    ],
    "bb_h_cycle": [
        ("he_alpha_beta", "Helios Alpha Holdings Ltd", "Interest in Helios Beta Capital Ltd", "20.00%"),
        ("he_beta_alpha", "Helios Beta Capital Ltd", "Interest in Helios Alpha Holdings Ltd", "10.00%"),
    ],
    "bb_h_lin": [
        ("he_lin_alpha", "Dr. Wei-Chun Lin", "Helios Alpha Holdings Ltd / chairman", "65.00%"),
        ("he_lin_beta", "Dr. Wei-Chun Lin", "Helios Beta Capital Ltd / chairman", "15.00%"),
    ],
    "bb_h_sato": [
        ("he_sato_alpha", "Kenji Sato", "Helios Alpha Holdings Ltd / director", "25.00%"),
        ("he_sato_beta", "Kenji Sato", "Helios Beta Capital Ltd / director", "65.00%"),
    ],
    "bb_c_denom": [
        (None, "Statement of issued capital", "Authorized: 10,000,000 shares. Issued & Outstanding: 2,000,000 shares.", ""),
        ("ce_esop_target", "Unallocated ESOP Reserve", "Footnote (1): 360,000 ordinary shares reserved out of 2,000,000 issued.", "18.00%"),
    ],
    "bb_c_claire": [
        ("ce_claire_target", "Claire Ashford", "840,000 ordinary shares / Managing partner", "42.00%"),
    ],
    "bb_c_robert": [
        ("ce_robert_target", "Robert H. Patel", "640,000 ordinary shares", "32.00%"),
    ],
    "bb_c_blurry_fax": [
        ("ce_thames_target", "Thames Nominees Ltd", "Ordinary shares / transferred by facsimile", "160,000"),
    ],
}
