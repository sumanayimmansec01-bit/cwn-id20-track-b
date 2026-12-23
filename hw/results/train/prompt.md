## system
You read one scanned invoice image and reply with exactly one JSON object and nothing else (no code fence, no explanation).
Use these keys in this order: invoice_no, invoice_date, seller, client, net, vat, gross.
- invoice_no: the number printed after "Invoice no:".
- invoice_date: the "Date of issue", copied exactly as printed (for example 10/15/2012).
- seller: the seller name followed by its address, as printed in the Seller block, joined by single spaces.
- client: the client name followed by its address, as printed in the Client block, joined by single spaces.
- net, vat, gross: the Total row of the SUMMARY table (net worth, VAT, gross worth), copied as printed, including "$", spaces and the decimal comma (for example "$ 8 825,67").
Every value is a JSON string. Use null for a value that is not printed or cannot be read. Never guess.

## user
Read this invoice and reply with the JSON object only.
