# NPD APP – AppSheet form layouts (read 9-Dec-2026)

Full column rules (formula, initial value, show if, valid if, required): Google Sheet
"NPD AppSheet – column formulas & conditions" (1rA0r09ElKcLRzEHMYiINm9lL0CAZ2W3SAPpFG9cqrnE).

Owner decisions (9-Dec-2026):
- Forms stay view-only (Save off) until switch-over from AppSheet.
- Fix AppSheet formula mistakes (PHP/Plate Board GSM, F2 BS /2000, B+C take-up 1.33, PHP creasor show-if, cutter location, B+B ply).
- Cutting size rule: +40 (AppSheet): (L + B) OD x 2 + 40.

## Companies_Form
Company, Email, Contact Person, Contact Number, Sales Person, Address, District, PIN, State, GST Type, PAN No, GST NO,
PAYMENT TERMS, OPENING BALANCE, OVERDUES, TARGET, REFF. PERSON, Priority, Followup Frequency, Auto Email, Followup Approval
Required: Company, Address, District, State (from States table), Contact Person, Contact Number, PIN, Sales Person, GST Type (Registered / Un-Registered)

## Add Item (NPD form)
BOX TYPE, Company Id, Customer Name, Item Name, ERP, Rate, Flute Type, Ply, No Of Parts, Length (ID), Breadth (ID), Height (ID),
Length (OD), Breadth (OD), Height (OD), PS-L1, PS L1-BF, PS F1, PS F1-BF, PS L2, PS L2-BF, PS F2, PS F2-BF, PS L3, PS L3-BF,
Material Weight inside in One Box, Stack Height, Safety Factor, CS (Kg) Std, CS (Kg) Target, BS (kg/cm2) Std, BS (kg/cm2) Calculated,
REEL Actual with TRIMMING, Standard Weight(gms), Calculated Weight, Calculated Weight per Box, Standard B GSM, Calculated B GSM,
Stitching/Gluing, RSL1, RSL1-BF, RSF2, RSF2-BF, RSL3, RSL3-BF, RSF4, RSF4-BF, RSL5, RSF5-BF, Flap Size, Color Id 1, Color Id 2,
PLAIN BOX, Whether Plate Applicable, Whether PHP Applicable, Related PLATE ITEM MASTERs, Related PHP ITEM MASTERs, RAPC,
Cutting Size, UPS, Rapc for single box, No Of Die Cut Ups(No Of Boxes In One Die Sheet), Weight and Pack Details, UOM, MANUAL RAPC

## PHP ITEM MASTER_Form
ERP Item Code, Company, Master Item Name ERP Code, CATEGORY, Item Name, Rate, Length, Breadth, Height, Creasor 1, Creasor 2,
No. of Ply, Number of Sets/ Pcs per Box, Flute Type, L1, L1 BF, F1, F1 BF, L2, L2 BF, F2, F2 BF, L3, L3 BF, Board GSM (req) GM/m2,
Holes Oreintation (L ), Holes Oreintation (W), No. of Length Plates, No. of Width Plates, FOC or non FOC, If Non FOC then Rate

## PLATE ITEM MASTER_Form
ERP Item Code, Master Item Name ERP Code, Company, CATEGORY, Item Name, Rate, Length, Breadth, Height, Creasor 1, Creasor 2,
No. of Ply, Number of Sets/ Pcs per Box, Flute Type, L1, L1 BF, F1, F1 BF, L2, L2 BF, F2, F2 BF, L3, L3 BF, Board GSM (req) GM/m2,
FOC or non FOC, If Non FOC then Rate, Deviation
