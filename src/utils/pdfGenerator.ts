import { lightenColor, getColorAsHslVar } from './colorUtils';
import { renderHeaderHTML, getTemplateCSS, TemplateName } from './pdfTemplates';
import { generateDocumentNumberAPI } from './documentNumbering';
import { resolveCurrency, resolvePdfBackground, preloadPdfBackground } from './activeCompanyConfig';

// PDF Generation utility using HTML to print/PDF conversion
// Since we don't have jsPDF installed, I'll create a simple HTML-to-print function
// In a real app, you'd want to use a proper PDF library like jsPDF or react-pdf
//
// IMPORTANT: All PDFs (invoices, receipts, quotations, etc.) are GUARANTEED to include line items:
// - Invoices: Uses invoice_items from the database
// - Receipts: Uses receipt_items (snapshot from payment time) if available, falls back to invoice_items, then payment_allocations, then creates single line item
//   * receipt_items is the authoritative source - it captures the items at the time the receipt was created
//   * Fallback to invoice_items ensures we have items even if receipt_items snapshot wasn't created
//   * Payment allocations are a last resort for payment-only receipts
// - Quotations: Uses quotation_items from the database
// - Delivery Notes: Uses invoice_items or delivery items
// This ensures every PDF document has detailed line-item breakdown and receipts show the correct items from the payment moment

export interface DocumentData {
  type: 'quotation' | 'invoice' | 'remittance' | 'proforma' | 'delivery' | 'statement' | 'receipt' | 'lpo';
  number: string;
  date: string;
  lpo_number?: string;
  invoice_number?: string; // For receipts to show related invoice
  pdfTemplate?: TemplateName; // PDF template to use (default, helix, compact, etc.)
  customer: {
    name: string;
    email?: string;
    phone?: string;
    address?: string;
    city?: string;
    country?: string;
  };
  company?: CompanyDetails; // Optional company details override
  items?: Array<{
    description: string;
    quantity: number;
    unit_price: number;
    discount_percentage?: number;
    discount_before_vat?: number;
    discount_amount?: number;
    tax_percentage?: number;
    tax_amount?: number;
    tax_inclusive?: boolean;
    line_total: number;
    unit_of_measure?: string;
    transaction_date?: string;
    reference?: string;
    debit?: number;
    credit?: number;
    transaction_type?: string;
    balance?: number;
    days_overdue?: number;
    due_date?: string;
  }>;
  subtotal?: number;
  tax_amount?: number;
  total_amount: number;
  paid_amount?: number;
  credit_note_total?: number;
  balance_due?: number;
  notes?: string;
  terms_and_conditions?: string;
  valid_until?: string; // For proforma invoices
  due_date?: string; // For invoices
  // Delivery note specific fields
  delivery_date?: string;
  delivery_address?: string;
  delivery_method?: string;
  carrier?: string;
  tracking_number?: string;
  delivered_by?: string;
  received_by?: string;
}

// Company details interface
interface CompanyDetails {
  name: string;
  address?: string;
  city?: string;
  country?: string;
  phone?: string;
  email?: string;
  logo_url?: string;
  primary_color?: string;
  pdf_template?: string;
  pdf_footer_line1?: string;
  pdf_footer_line2?: string;
  pdf_footer_enabled_docs?: string[] | string;
  currency?: string;
  pdf_background_image?: string;
  pdf_background_opacity?: number | string;
}

// Default company details (fallback) - logo will be determined dynamically
const DEFAULT_COMPANY: CompanyDetails = {
  name: 'Your Company',
  logo_url: '/allure-logo.png',
  primary_color: '#6B7280',
};

// Helper function to determine which columns have values
const analyzeColumns = (items: DocumentData['items']) => {
  if (!items || items.length === 0) return {};

  const columns = {
    discountPercentage: false,
    discountBeforeVat: false,
    discountAmount: false,
    taxPercentage: false,
    taxAmount: false,
  };

  items.forEach(item => {
    if (item.discount_percentage && item.discount_percentage > 0) {
      columns.discountPercentage = true;
    }
    if (item.discount_before_vat && item.discount_before_vat > 0) {
      columns.discountBeforeVat = true;
    }
    if (item.discount_amount && item.discount_amount > 0) {
      columns.discountAmount = true;
    }
    if (item.tax_percentage && item.tax_percentage > 0) {
      columns.taxPercentage = true;
    }
    if (item.tax_amount && item.tax_amount > 0) {
      columns.taxAmount = true;
    }
  });

  return columns;
};

export const generatePDF = (data: DocumentData, downloadAsFile: boolean = true) => {
  // Use company details from data or fall back to defaults
  const company = data.company || DEFAULT_COMPANY;

  const primaryColor = company.primary_color || '#6B7280';
  const primaryColorLight = lightenColor(primaryColor, 25);
  const hslColor = getColorAsHslVar(primaryColor);

  // Get PDF template (defaults to 'default' for backward compatibility)
  const templateName = data.pdfTemplate || company.pdf_template || 'default';

  // Full-page background image (admin setting in Company Settings > Branding)
  const background = resolvePdfBackground(company);
  const backgroundCSS = background.url ? `
        .page {
          isolation: isolate;
        }
        .pdf-bg-layer {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background-image: url("${background.url.replace(/"/g, '\\"')}");
          background-size: cover;
          background-position: center;
          background-repeat: no-repeat;
          opacity: ${background.opacity};
          z-index: -1;
          pointer-events: none;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }` : '';
  const backgroundHTML = background.url ? '<div class="pdf-bg-layer"></div>' : '';

  // Analyze which columns have values
  const visibleColumns = analyzeColumns(data.items);
  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-KE', {
      style: 'currency',
      currency: resolveCurrency(company.currency),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(amount);
  };

  const formatDate = (date: string) => {
    return new Date(date).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  };

  const documentTitle = data.type === 'proforma' ? 'Proforma Invoice' :
                       data.type === 'delivery' ? 'Delivery Note' :
                       data.type === 'statement' ? 'Customer Statement' :
                       data.type === 'receipt' ? 'Payment Receipt' :
                       data.type === 'remittance' ? 'Remittance Advice' :
                       data.type === 'lpo' ? 'Purchase Order' :
                       data.type.charAt(0).toUpperCase() + data.type.slice(1);
    const customerName = data.customer?.name || '';
    const firstName = customerName.trim().split(/\s+/)[0] || '';
    const namePart = firstName ? `-${firstName}` : '';
    const docNumber = data.number.replace(/\//g, '-');
    const datePart = new Date().toISOString().split('T')[0];
  
  const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <title>${documentTitle}-${docNumber}${namePart}-${datePart}</title>
      <meta charset="UTF-8">
      <style>
        ${backgroundCSS}
        @page {
          size: A4;
          margin: 15mm;
        }
        
        * {
          box-sizing: border-box;
        }
        
        body {
          font-family: 'Arial', sans-serif;
          margin: 0;
          padding: 0;
          color: #333;
          line-height: 1.4;
          font-size: 12px;
          background: white;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }

        .page {
          width: 210mm;
          min-height: 100vh;
          margin: 0 auto;
          background: white;
          box-shadow: 0 0 10px rgba(0,0,0,0.1);
          padding: 20mm;
          position: relative;
          display: flex;
          flex-direction: column;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }
        
        /* Template-specific header styles */
        ${getTemplateCSS(templateName, primaryColor)}
        
        
        .section-title {
          font-size: 14px;
          font-weight: bold;
          color: ${primaryColor};
          margin: 0 0 15px 0;
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }
        
        .customer-name {
          font-size: 16px;
          font-weight: bold;
          margin-bottom: 8px;
          color: #212529;
        }
        
        .customer-details {
          color: #666;
          line-height: 1.6;
        }
        
        .items-section {
          margin: 30px 0;
        }
        
        .items-table {
          width: 100%;
          border-collapse: collapse;
          margin: 10px 0;
          font-size: 11px;
          border: 2px solid ${primaryColor};
          border-radius: 8px;
          overflow: hidden;
          table-layout: auto;
        }

        .items-table thead {
          background: ${primaryColor};
          color: white;
        }

        .items-table th {
          padding: 4px 6px;
          text-align: center;
          font-weight: bold;
          font-size: 10px;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          border-right: 1px solid rgba(255,255,255,0.2);
          word-break: break-word;
        }

        .items-table th:last-child {
          border-right: none;
        }

        .items-table td {
          padding: 3px 6px;
          border-bottom: 1px solid #e9ecef;
          border-right: 1px solid #e9ecef;
          text-align: center;
          vertical-align: middle;
          word-wrap: break-word;
          overflow-wrap: break-word;
          hyphens: auto;
        }

        .items-table td:last-child {
          border-right: none;
        }

        .items-table tbody tr:last-child td {
          border-bottom: none;
        }

        .items-table tbody tr:nth-child(even) {
          background: #f8f9fa;
        }

        .items-table tbody tr:hover {
          background: #e3f2fd;
        }

        .description-cell {
          text-align: left !important;
          word-wrap: break-word;
          overflow-wrap: break-word;
          hyphens: auto;
        }

        .amount-cell {
          text-align: right !important;
          font-weight: 500;
          white-space: nowrap;
        }

        .center {
          text-align: center !important;
        }
        
        .totals-section {
          margin-top: 20px;
          display: flex;
          justify-content: flex-end;
        }
        
        .totals-table {
          width: 300px;
          border-collapse: collapse;
          font-size: 12px;
        }
        
        .totals-table td {
          padding: 8px 15px;
          border: none;
        }
        
        .totals-table .label {
          text-align: left;
          color: #495057;
          font-weight: 500;
        }
        
        .totals-table .amount {
          text-align: right;
          font-weight: 600;
          color: #212529;
        }
        
        .totals-table .subtotal-row {
          border-top: 1px solid #dee2e6;
        }
        
        .totals-table .total-row {
          border-top: 2px solid ${primaryColor};
          background: #f8f9fa;
        }

        .totals-table .total-row .label {
          font-size: 14px;
          font-weight: bold;
          color: ${primaryColor};
        }

        .totals-table .total-row .amount {
          font-size: 16px;
          font-weight: bold;
          color: ${primaryColor};
        }
        
        .notes-section {
          margin-top: 8px;
          display: block;
        }

        .notes, .terms {
          margin-bottom: 5px;
          padding: 0;
          background: transparent;
          border-radius: 0;
          border: none;
        }
        
        .section-subtitle {
          font-size: 11px;
          font-weight: bold;
          color: ${primaryColor};
          margin: 0 0 3px 0;
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }
        
        .notes-content, .terms-content {
          font-size: 10px;
          line-height: 0.7;
          color: #333;
          white-space: pre-wrap;
          word-wrap: break-word;
          overflow-wrap: break-word;
        }
        
        .footer {
          position: relative;
          text-align: center;
          font-size: 10px;
          color: #333;
          border-top: 2px solid #000;
          margin-top: auto;
          padding: 15px 0;
          line-height: 1.5;
        }
        
        .delivery-info-section {
          margin: 25px 0;
          padding: 0;
          background: transparent;
          border-radius: 0;
          border: none;
        }

        .delivery-details {
          margin-top: 15px;
        }

        .delivery-row {
          display: flex;
          gap: 20px;
          margin-bottom: 12px;
        }

        .delivery-field {
          flex: 1;
          min-width: 0;
        }

        .delivery-field.full-width {
          flex: 100%;
        }

        .field-label {
          font-size: 10px;
          font-weight: bold;
          color: ${primaryColor};
          margin-bottom: 4px;
          text-transform: uppercase;
        }

        .field-value {
          font-size: 11px;
          color: #333;
          line-height: 1.4;
          word-wrap: break-word;
        }

        .signature-section {
          margin: 30px 0 20px 0;
          padding: 20px;
          border-top: 1px solid #e9ecef;
        }

        .signature-row {
          display: flex;
          gap: 40px;
        }

        .signature-box {
          flex: 1;
          text-align: center;
        }

        .signature-label {
          font-size: 11px;
          font-weight: bold;
          color: ${primaryColor};
          margin-bottom: 20px;
          text-transform: uppercase;
        }

        .signature-line {
          font-size: 12px;
          font-weight: bold;
          color: #333;
          border-bottom: 1px solid #333;
          margin-bottom: 10px;
          padding-bottom: 5px;
          min-height: 20px;
        }

        .signature-date {
          font-size: 10px;
          color: #666;
        }

        .watermark {
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%) rotate(-45deg);
          font-size: 72px;
          color: color-mix(in srgb, ${primaryColor} 10%, transparent);
          font-weight: bold;
          z-index: -1;
          pointer-events: none;
          text-transform: uppercase;
          letter-spacing: 5px;
        }
        
        @media print {
          body {
            background: white;
          }
          
          .page {
            box-shadow: none;
            margin: 0;
            padding: 0;
          }
          
          .watermark {
            display: ${data.type === 'proforma' ? 'block' : 'none'};
          }
        }
        
        @media screen {
          body {
            background: #f5f5f5;
            padding: 20px;
          }
        }
        \n        .payment-banner {\n          background: transparent;\n          padding: 8px 0;\n          margin-bottom: 20px;\n          border-left: none;\n          font-size: 10px;\n          color: #333;\n          text-align: center;\n          border-radius: 0;\n          font-weight: 600;\n        }\n      </style>
    </head>
    <body>
      <div class="page">
        ${backgroundHTML}
        <!-- Watermark for proforma invoices -->
        ${data.type === 'proforma' ? '<div class="watermark">Proforma</div>' : ''}
        
        <!-- Header Section - Generated by Template System -->
        ${renderHeaderHTML(company as any, {
          documentTitle,
          documentNumber: data.number,
          documentDate: formatDate(data.date),
          customer: data.customer,
          relatedDocument: data.due_date ? {
            label: data.type === 'lpo' ? 'Expected Delivery' : 'Due Date',
            value: formatDate(data.due_date)
          } : undefined,
          additionalDetails: [
            ...(data.valid_until ? [{
              label: 'Valid Until',
              value: formatDate(data.valid_until)
            }] : []),
            ...(data.invoice_number && data.type === 'receipt' ? [{
              label: 'Related Invoice',
              value: data.invoice_number
            }] : []),
            ...(data.lpo_number && data.type !== 'lpo' ? [{
              label: 'LPO Number',
              value: data.lpo_number
            }] : []),
            {
              label: data.type === 'receipt' ? 'Amount Paid' : data.type === 'remittance' ? 'Total Payment' : data.type === 'lpo' ? 'Order Total' : 'Amount',
              value: formatCurrency(data.total_amount)
            }
          ]
        }, templateName, primaryColor)}

        <!-- Delivery Information Section (for delivery notes) -->
        ${data.type === 'delivery' ? `
        <div class="delivery-info-section">
          <div class="section-title">Delivery Information</div>
          <div class="delivery-details">
            <div class="delivery-row">
              ${data.delivery_date ? `
              <div class="delivery-field">
                <div class="field-label">Delivery Date:</div>
                <div class="field-value">${new Date(data.delivery_date).toLocaleDateString()}</div>
              </div>
              ` : ''}
              ${data.delivery_method ? `
              <div class="delivery-field">
                <div class="field-label">Delivery Method:</div>
                <div class="field-value">${data.delivery_method}</div>
              </div>
              ` : ''}
            </div>

            ${data.delivery_address ? `
            <div class="delivery-row">
              <div class="delivery-field full-width">
                <div class="field-label">Delivery Address:</div>
                <div class="field-value">${data.delivery_address}</div>
              </div>
            </div>
            ` : ''}

            <div class="delivery-row">
              ${data.carrier ? `
              <div class="delivery-field">
                <div class="field-label">Carrier:</div>
                <div class="field-value">${data.carrier}</div>
              </div>
              ` : ''}
              ${data.tracking_number ? `
              <div class="delivery-field">
                <div class="field-label">Tracking Number:</div>
                <div class="field-value">${data.tracking_number}</div>
              </div>
              ` : ''}
            </div>

            <div class="delivery-row">
              ${data.delivered_by ? `
              <div class="delivery-field">
                <div class="field-label">Delivered By:</div>
                <div class="field-value">${data.delivered_by}</div>
              </div>
              ` : ''}
              ${data.received_by ? `
              <div class="delivery-field">
                <div class="field-label">Received By:</div>
                <div class="field-value">${data.received_by}</div>
              </div>
              ` : ''}
            </div>
          </div>
        </div>
        ` : ''}

        <!-- Items Section -->
        ${data.items && data.items.length > 0 ? `
        <div class="items-section">
          <table class="items-table">
            <thead>
              <tr>
                ${data.type === 'delivery' ? `
                <th style="width: 5%;">#</th>
                <th style="width: 40%;">Item Description</th>
                <th style="width: 15%;">Ordered Qty</th>
                <th style="width: 15%;">Delivered Qty</th>
                <th style="width: 15%;">Unit</th>
                <th style="width: 10%;">Status</th>
                ` : data.type === 'statement' ? `
                <th style="width: 12%;">Date</th>
                <th style="width: 25%;">Description</th>
                <th style="width: 15%;">Reference</th>
                <th style="width: 12%;">Debit</th>
                <th style="width: 12%;">Credit</th>
                <th style="width: 12%;">Balance</th>
                ` : data.type === 'remittance' ? `
                <th style="width: 15%;">Date</th>
                <th style="width: 15%;">Document Type</th>
                <th style="width: 20%;">Document Number</th>
                <th style="width: 16%;">Invoice Amount</th>
                <th style="width: 16%;">Credit Amount</th>
                <th style="width: 18%;">Payment Amount</th>
                ` : `
                <th style="width: 5%;">#</th>
                <th style="width: ${visibleColumns.discountPercentage || visibleColumns.discountBeforeVat || visibleColumns.discountAmount || visibleColumns.taxPercentage || visibleColumns.taxAmount ? '30%' : '40%'};">Description</th>
                <th style="width: 10%;">Qty</th>
                <th style="width: 15%;">Unit Price</th>
                ${visibleColumns.discountPercentage ? '<th style="width: 10%;">Disc %</th>' : ''}
                ${visibleColumns.discountBeforeVat ? '<th style="width: 12%;">Disc Before VAT</th>' : ''}
                ${visibleColumns.discountAmount ? '<th style="width: 12%;">Disc Amount</th>' : ''}
                ${visibleColumns.taxPercentage ? '<th style="width: 10%;">Tax %</th>' : ''}
                ${visibleColumns.taxAmount ? '<th style="width: 12%;">Tax Amount</th>' : ''}
                <th style="width: 15%;">Total</th>
                `}
              </tr>
            </thead>
            <tbody>
              ${data.items.map((item, index) => `
                <tr>
                  ${data.type === 'statement' ? `
                  <td>${formatDate((item as any).transaction_date)}</td>
                  <td class="description-cell">${item.description}</td>
                  <td>${(item as any).reference}</td>
                  <td class="amount-cell">${(item as any).debit > 0 ? formatCurrency((item as any).debit) : ''}</td>
                  <td class="amount-cell">${(item as any).credit > 0 ? formatCurrency((item as any).credit) : ''}</td>
                  <td class="amount-cell">${formatCurrency(item.line_total)}</td>
                  ` : data.type === 'remittance' ? `
                  <td>${formatDate((item as any).document_date)}</td>
                  <td>${(item as any).description ? (item as any).description.split(':')[0] : 'Payment'}</td>
                  <td>${(item as any).description ? (item as any).description.split(':')[1] || (item as any).description : ''}</td>
                  <td class="amount-cell">${(item as any).invoice_amount ? formatCurrency((item as any).invoice_amount) : ''}</td>
                  <td class="amount-cell">${(item as any).credit_amount ? formatCurrency((item as any).credit_amount) : ''}</td>
                  <td class="amount-cell" style="font-weight: bold;">${formatCurrency(item.line_total)}</td>
                  ` : `
                  <td>${index + 1}</td>
                  <td class="description-cell">${item.description}</td>
                  ${data.type === 'delivery' ? `
                  <td>${(item as any).quantity_ordered || item.quantity}</td>
                  <td style="font-weight: bold; color: ${(item as any).quantity_delivered >= (item as any).quantity_ordered ? '#2BB673' : '#F59E0B'};">${(item as any).quantity_delivered || item.quantity}</td>
                  <td>${(item as any).unit_of_measure || 'pcs'}</td>
                  <td style="font-size: 10px;">
                    ${(item as any).quantity_delivered >= (item as any).quantity_ordered ?
                      '<span style="color: #2BB673; font-weight: bold;">✓ Complete</span>' :
                      '<span style="color: #F59E0B; font-weight: bold;">⚠ Partial</span>'
                    }
                  </td>
                  ` : `
                  <td>${item.quantity}</td>
                  <td class="amount-cell">${formatCurrency(item.unit_price)}</td>
                  ${visibleColumns.discountPercentage ? `<td>${item.discount_percentage || 0}%</td>` : ''}
                  ${visibleColumns.discountBeforeVat ? `<td>${(item.discount_before_vat || 0)}%</td>` : ''}
                  ${visibleColumns.discountAmount ? `<td class="amount-cell">${formatCurrency(item.discount_amount || 0)}</td>` : ''}
                  ${visibleColumns.taxPercentage ? `<td>${item.tax_percentage || 0}%</td>` : ''}
                  ${visibleColumns.taxAmount ? `<td class="amount-cell">${formatCurrency(item.tax_amount || 0)}</td>` : ''}
                  <td class="amount-cell">${formatCurrency(item.line_total)}</td>
                  `}
                  `}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ` : ''}
        
        <!-- Totals Section (not for delivery notes) -->
        ${data.type !== 'delivery' ? `
        <div class="totals-section">
          <table class="totals-table">
            ${data.subtotal ? `
            <tr class="subtotal-row">
              <td class="label">Subtotal:</td>
              <td class="amount">${formatCurrency(data.subtotal)}</td>
            </tr>
            ` : ''}
            ${data.tax_amount ? `
            <tr>
              <td class="label">Tax Amount:</td>
              <td class="amount">${formatCurrency(data.tax_amount)}</td>
            </tr>
            ` : ''}
            <tr class="total-row">
              <td class="label">${data.type === 'statement' ? 'TOTAL OUTSTANDING:' : 'TOTAL:'}</td>
              <td class="amount">${formatCurrency(data.total_amount)}</td>
            </tr>
            ${(data.type === 'invoice' || data.type === 'proforma') && data.paid_amount !== undefined ? `
            ${data.credit_note_total ? `
            <tr class="payment-info">
              <td class="label">Credit Notes:</td>
              <td class="amount" style="color: #2563EB;">-${formatCurrency(data.credit_note_total)}</td>
            </tr>
            ` : ''}
            <tr class="payment-info">
              <td class="label">Paid Amount:</td>
              <td class="amount" style="color: #2BB673;">${formatCurrency(data.paid_amount || 0)}</td>
            </tr>
            <tr class="balance-info">
              <td class="label" style="font-weight: bold;">Balance Due:</td>
              <td class="amount" style="font-weight: bold; color: ${(data.balance_due || 0) > 0 ? '#DC2626' : '#2BB673'};">${formatCurrency(data.balance_due || 0)}</td>
            </tr>
            ` : ''}
          </table>
        </div>
        ` : ''}

        <!-- Signature Section (for delivery notes) -->
        ${data.type === 'delivery' ? `
        <div class="signature-section">
          <div class="signature-row">
            <div class="signature-box">
              <div class="signature-label">Delivered By:</div>
              <div class="signature-line">${data.delivered_by || '_________________________'}</div>
              <div class="signature-date">Date: ${data.delivery_date ? new Date(data.delivery_date).toLocaleDateString() : '__________'}</div>
            </div>
            <div class="signature-box">
              <div class="signature-label">Received By:</div>
              <div class="signature-line">${data.received_by || '_________________________'}</div>
              <div class="signature-date">Date: __________</div>
            </div>
          </div>
        </div>
        ` : ''}

        <!-- Terms & Conditions (invoice, proforma, quotation) -->
        ${(data.type === 'invoice' || data.type === 'proforma' || data.type === 'quotation') ? `
        <div class="notes-section">
          <div class="terms">
            <div class="section-subtitle">Terms &amp; Conditions</div>
            <div class="notes-content">${data.terms_and_conditions || ''}</div>
          </div>
        </div>
        ` : ''}

        <!-- Footer -->
        <div class="footer">
          ${(() => {
            const enabledDocs = company.pdf_footer_enabled_docs;
            let parsedDocs: string[] = [];
            if (Array.isArray(enabledDocs)) {
              parsedDocs = enabledDocs;
            } else if (typeof enabledDocs === 'string' && enabledDocs.trim() !== '') {
              try {
                let parsed: unknown = JSON.parse(enabledDocs);
                let guard = 0;
                while (typeof parsed === 'string' && guard < 5) {
                  parsed = JSON.parse(parsed as string);
                  guard++;
                }
                if (Array.isArray(parsed)) {
                  parsedDocs = parsed.filter((v): v is string => typeof v === 'string');
                }
              } catch {
                parsedDocs = [];
              }
            }
            const isEnabled = parsedDocs.includes(data.type);

            if (isEnabled && (company.pdf_footer_line1 || company.pdf_footer_line2)) {
              return `
                <div style="display: flex; flex-direction: column; gap: 4px; text-align: center;">
                  ${company.pdf_footer_line1 ? `<div style="font-weight: 500; font-size: 10px;">${company.pdf_footer_line1}</div>` : ''}
                  ${company.pdf_footer_line2 ? `<div style="font-size: 10px;">${company.pdf_footer_line2}</div>` : ''}
                </div>
              `;
            }

            // Fallback to default behavior
            return `
              ${data.type === 'proforma' ? '<em>This is a proforma invoice and not a request for payment</em>' : ''}
              ${data.type === 'delivery' ? '<em>This delivery note confirms the items delivered and includes detailed line items</em>' : ''}
              ${data.type === 'receipt' ? '<em>This receipt serves as proof of payment received and includes detailed line items breakdown</em>' : ''}
              ${data.type === 'remittance' ? '<em>This remittance advice details payments made to your account with itemized breakdown</em>' : ''}
              ${data.type === 'lpo' ? '<em>This Local Purchase Order serves as an official request for goods/services with detailed items</em>' : ''}
              ${data.type === 'invoice' ? '<em>This invoice includes detailed line items and billing information</em>' : ''}
              ${data.type === 'quotation' ? '<em>This quotation includes detailed line items and pricing breakdown</em>' : ''}
              ${data.type === 'statement' ? '<em>This statement includes detailed transaction history</em>' : ''}
            `;
          })()}
        </div>
      </div>
    </body>
    </html>
  `;

  // Generate filename based on document type, number and customer first name
  const generateFilename = () => {
    const date = new Date().toISOString().split('T')[0];
    const docNumber = data.number.replace(/\//g, '-');
    const typeLabel = data.type === 'proforma' ? 'PROFORMA' :
                      data.type === 'delivery' ? 'DELIVERY' :
                      data.type === 'statement' ? 'STATEMENT' :
                      data.type === 'receipt' ? 'RECEIPT' :
                      data.type === 'remittance' ? 'REMITTANCE' :
                      data.type === 'lpo' ? 'LPO' :
                      data.type.toUpperCase();
    // Extract customer first name for filename
    const customerName = data.customer?.name || '';
    const firstName = customerName.trim().split(/\s+/)[0] || '';
    const namePart = firstName ? `-${firstName}` : '';
    return `${typeLabel}-${docNumber}${namePart}-${date}.pdf`;
  };

  if (downloadAsFile) {
    // Convert HTML to blob and download as PDF
    try {
      const blob = new Blob([htmlContent], { type: 'text/html' });
      const url = window.URL.createObjectURL(blob);

      // Create a hidden iframe for print-to-PDF
      const iframe = document.createElement('iframe');
      iframe.style.display = 'none';
      iframe.src = url;
      document.body.appendChild(iframe);

      // Trigger print after iframe loads (and the background image is decoded)
      iframe.onload = () => {
        void (async () => {
          await preloadPdfBackground(background.url);
          setTimeout(() => {
            iframe.focus();
            // Set document title so browser uses filename in Save As dialog
            // Browsers read the main document title for print dialog filename
            const prevTitle = document.title;
            document.title = generateFilename();
            try {
              const win = iframe.contentWindow;
              if (win?.document) {
                win.document.title = generateFilename();
              }
            } catch {}
            iframe.contentWindow?.print();
            // Restore original title after a short delay
            setTimeout(() => {
              document.title = prevTitle;
            }, 1000);

            // Clean up after a delay
            setTimeout(() => {
              document.body.removeChild(iframe);
              window.URL.revokeObjectURL(url);
            }, 500);
          }, 300);
        })();
      };

      return iframe;
    } catch (error) {
      console.error('Error generating PDF blob:', error);
      // Fallback to window.open approach
      const printWindow = window.open('', '_blank');
      if (!printWindow) {
        throw new Error('Could not open print window. Please allow popups.');
      }

      printWindow.document.write(htmlContent);
      printWindow.document.close();

      // Set document title so browser uses filename in Save As dialog
      const prevTitle = document.title;
      document.title = generateFilename();
      try { printWindow.document.title = generateFilename(); } catch {}

      // Wait for content (and the background image) to load before printing
      printWindow.onload = () => {
        void (async () => {
          await preloadPdfBackground(background.url);
          setTimeout(() => {
            printWindow.print();
            setTimeout(() => {
              document.title = prevTitle;
            }, 1000);
          }, 500);
        })();
      };

      // Fallback if onload doesn't fire
      setTimeout(() => {
        if (printWindow && !printWindow.closed) {
          printWindow.print();
          document.title = prevTitle;
        }
      }, 1000);

      return printWindow;
    }
  } else {
    // Original window.open approach for backwards compatibility
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      throw new Error('Could not open print window. Please allow popups.');
    }

    printWindow.document.write(htmlContent);
    printWindow.document.close();

    // Wait for content to load before printing
    printWindow.onload = () => {
      setTimeout(() => {
        printWindow.print();
      }, 500);
    };

    // Fallback if onload doesn't fire
    setTimeout(() => {
      if (printWindow && !printWindow.closed) {
        printWindow.print();
      }
    }, 1000);

    return printWindow;
  }
};

// Function for generating payment receipt PDF with payment details
export const generatePaymentReceiptPDF = async (payment: any, company?: CompanyDetails) => {
  // Format payment amount (amounts may be prefixed with any currency symbol/code)
  const paymentAmount = typeof payment.amount === 'string' ?
    parseFloat(payment.amount.replace(/[^0-9.-]+/g, '')) :
    payment.amount;

  // Prioritize actual invoice line items if available, otherwise use payment allocations
  let items: any[] = [];

  // First, try to use actual invoice items if available
  if (payment.invoice_items && payment.invoice_items.length > 0) {
    items = payment.invoice_items.map((item: any) => {
      const quantity = Number(item.quantity || 0);
      const unitPrice = Number(item.unit_price || 0);
      const taxAmount = Number(item.tax_amount || 0);
      const discountAmount = Number(item.discount_amount || 0);
      const computedLineTotal = quantity * unitPrice - discountAmount + taxAmount;

      return {
        description: item.description || item.product_name || item.products?.name || 'Unknown Item',
        quantity: quantity,
        unit_price: unitPrice,
        discount_percentage: Number(item.discount_percentage || 0),
        discount_before_vat: Number(item.discount_before_vat || 0),
        discount_amount: discountAmount,
        tax_percentage: Number(item.tax_percentage || 0),
        tax_amount: taxAmount,
        tax_inclusive: item.tax_inclusive || false,
        line_total: Number(item.line_total ?? computedLineTotal),
        unit_of_measure: item.products?.unit_of_measure || item.unit_of_measure || 'pcs',
      };
    });
  }

  // Fallback to payment allocations if no invoice items
  if (items.length === 0 && payment.payment_allocations && payment.payment_allocations.length > 0) {
    items = payment.payment_allocations.map((allocation: any) => ({
      description: allocation.invoice_number ?
        `Invoice ${allocation.invoice_number}${allocation.invoice_date ? ` - ${new Date(allocation.invoice_date).toLocaleDateString()}` : ''}` :
        'Payment Allocation',
      quantity: 1,
      unit_price: allocation.allocated_amount || allocation.amount_allocated || 0,
      tax_percentage: 0,
      tax_amount: 0,
      tax_inclusive: false,
      line_total: allocation.allocated_amount || allocation.amount_allocated || 0,
      unit_of_measure: 'payment',
    }));
  }

  // Final fallback: create a single line item with the payment amount
  if (items.length === 0) {
    items = [{
      description: `Payment Received - ${payment.invoice_number ? `Invoice ${payment.invoice_number}` : 'Direct Receipt'}`,
      quantity: 1,
      unit_price: paymentAmount,
      discount_percentage: 0,
      tax_percentage: 0,
      tax_amount: 0,
      tax_inclusive: false,
      line_total: paymentAmount,
      unit_of_measure: 'payment',
    }];
  }

  const documentData: DocumentData = {
    type: 'receipt',
    number: payment.number || payment.payment_number || payment.receipt_number || `REC-${Date.now()}`,
    date: payment.date || payment.payment_date || payment.receipt_date || new Date().toISOString().split('T')[0],
    company: company,
    customer: {
      name: payment.customer || payment.customers?.name || 'Unknown Customer',
      email: payment.customers?.email,
      phone: payment.customers?.phone,
      address: payment.customers?.address,
      city: payment.customers?.city,
      country: payment.customers?.country,
    },
    // Include actual invoice items or payment allocations as line items
    items: items,
    subtotal: payment.subtotal || paymentAmount,
    tax_amount: payment.tax_amount || 0,
    total_amount: paymentAmount,
    paid_amount: paymentAmount,
    balance_due: 0,
    notes: `Payment Method: ${payment.payment_method?.replace('_', ' ') || payment.method?.replace('_', ' ') || 'Unknown'}\nReference: ${payment.reference_number || 'N/A'}`,
  };

  return generatePDF(documentData);
};

// Specific function for invoice PDF generation
// For receipts: The caller (DirectReceipts.tsx) should have already populated invoice.invoice_items
// with receipt_items (snapshot) if available, otherwise with invoice_items or payment_allocations
export const downloadInvoicePDF = async (invoice: any, documentType: 'INVOICE' | 'PROFORMA' | 'RECEIPT' = 'INVOICE', company?: CompanyDetails) => {
  let docType: 'proforma' | 'invoice' | 'receipt' = 'invoice';

  if (documentType === 'PROFORMA') {
    docType = 'proforma';
  } else if (documentType === 'RECEIPT') {
    docType = 'receipt';
  }

  // For receipts: invoice_items should contain receipt_items (snapshot from payment time)
  // prioritized over current invoice_items. The caller is responsible for this prioritization.
  // This ensures the receipt PDF shows the items as they were when the payment was made.
  // For proformas: use proforma_items if available
  let lineItems = invoice.invoice_items || invoice.proforma_items || [];

  // If no line items and this is a receipt or invoice, create a fallback item from the total
  if ((!lineItems || lineItems.length === 0) && (docType === 'receipt' || docType === 'invoice')) {
    const totalAmount = invoice.total_amount || 0;
    const subtotal = invoice.subtotal || totalAmount;
    const taxAmount = invoice.tax_amount || 0;

    lineItems = [{
      description: docType === 'receipt' ? (invoice.invoice_number ? `Invoice ${invoice.invoice_number} - Payment Received` : 'Payment Received') : invoice.invoice_number ? `Invoice ${invoice.invoice_number}` : 'Service/Product',
      quantity: 1,
      unit_price: subtotal,
      discount_percentage: 0,
      discount_before_vat: 0,
      discount_amount: 0,
      tax_percentage: taxAmount > 0 ? Math.round((taxAmount / subtotal) * 100 * 100) / 100 : 0,
      tax_amount: taxAmount,
      tax_inclusive: false,
      line_total: totalAmount,
      unit_of_measure: 'item',
    }];
  }

  // Transform line items to ensure proper formatting
  const transformedItems = lineItems.map((item: any) => {
    const quantity = Number(item.quantity || 0);
    const unitPrice = Number(item.unit_price || 0);
    const taxAmount = Number(item.tax_amount || 0);
    const discountAmount = Number(item.discount_amount || 0);
    const computedLineTotal = quantity * unitPrice - discountAmount + taxAmount;

    return {
      description: item.description || item.product_name || item.products?.name || 'Unknown Item',
      quantity: quantity,
      unit_price: unitPrice,
      discount_percentage: Number(item.discount_percentage || 0),
      discount_before_vat: Number(item.discount_before_vat || 0),
      discount_amount: discountAmount,
      tax_percentage: Number(item.tax_percentage || 0),
      tax_amount: taxAmount,
      tax_inclusive: item.tax_inclusive || false,
      line_total: Number(item.line_total ?? computedLineTotal),
      unit_of_measure: item.products?.unit_of_measure || item.unit_of_measure || 'pcs',
    };
  });

  // Recalculate totals from transformed items to ensure consistency and avoid string-related truthy issues
  // This handles the case where invoice.total_amount might be inconsistent with line items
  const calculatedTaxAmount = transformedItems.reduce((sum, item) => sum + (item.tax_amount || 0), 0);
  const calculatedTotalAmount = transformedItems.reduce((sum, item) => sum + (item.line_total || 0), 0);
  const calculatedSubtotal = calculatedTotalAmount - calculatedTaxAmount;

  const paidAmount = Number(invoice.paid_amount || 0);
  // Calculate balance due as the difference between total and paid to ensure consistency
  const calculatedBalanceDue = Math.max(0, calculatedTotalAmount - paidAmount);

  const documentData: DocumentData = {
    type: docType,
    number: invoice.number || invoice.payment_number || invoice.invoice_number || invoice.receipt_number || `DOC-${Date.now()}`,
    date: invoice.date || invoice.payment_date || invoice.invoice_date || invoice.receipt_date || new Date().toISOString().split('T')[0],
    due_date: invoice.due_date,
    lpo_number: invoice.lpo_number,
    invoice_number: docType === 'receipt' ? invoice.invoice_number : undefined, // Pass invoice_number for receipts
    company: company, // Pass company details
    customer: {
      name: invoice.customers?.name || 'Unknown Customer',
      email: invoice.customers?.email,
      phone: invoice.customers?.phone,
      address: invoice.customers?.address,
      city: invoice.customers?.city,
      country: invoice.customers?.country,
    },
    items: transformedItems,
    subtotal: calculatedSubtotal,
    tax_amount: calculatedTaxAmount,
    total_amount: calculatedTotalAmount,
    paid_amount: paidAmount,
    credit_note_total: Number(invoice.credit_note_total || 0),
    balance_due: calculatedBalanceDue,
    notes: invoice.notes,
    terms_and_conditions: invoice.terms_and_conditions,
  };

  return generatePDF(documentData);
};

// Function for quotation PDF generation
export const downloadQuotationPDF = async (quotation: any, company?: CompanyDetails) => {
  const documentData: DocumentData = {
    type: 'quotation',
    number: quotation.quotation_number,
    date: quotation.quotation_date,
    valid_until: quotation.valid_until,
    company: company, // Pass company details
    customer: {
      name: quotation.customers?.name || 'Unknown Customer',
      email: quotation.customers?.email,
      phone: quotation.customers?.phone,
      address: quotation.customers?.address,
      city: quotation.customers?.city,
      country: quotation.customers?.country,
    },
    items: quotation.quotation_items?.map((item: any) => {
      const quantity = Number(item.quantity || 0);
      const unitPrice = Number(item.unit_price || 0);
      const taxAmount = Number(item.tax_amount || 0);
      const discountAmount = Number(item.discount_amount || 0);
      const computedLineTotal = quantity * unitPrice - discountAmount + taxAmount;

      return {
        description: item.description || item.product_name || item.products?.name || 'Unknown Item',
        quantity: quantity,
        unit_price: unitPrice,
        discount_percentage: Number(item.discount_percentage || 0),
        discount_amount: discountAmount,
        tax_percentage: Number(item.tax_percentage || 0),
        tax_amount: taxAmount,
        tax_inclusive: item.tax_inclusive || false,
        line_total: Number(item.line_total ?? computedLineTotal),
        unit_of_measure: item.products?.unit_of_measure || item.unit_of_measure || 'pcs',
      };
    }) || [],
    subtotal: quotation.subtotal,
    tax_amount: quotation.tax_amount,
    total_amount: quotation.total_amount,
    notes: quotation.notes,
    terms_and_conditions: quotation.terms_and_conditions,
  };

  return generatePDF(documentData);
};

// Function for generating customer statement PDF
export const generateCustomerStatementPDF = async (customer: any, invoices: any[], payments: any[], creditNotes: any[] = [], statementData?: any, company?: CompanyDetails) => {
  const today = new Date();
  const statementDate = statementData?.statement_date || today.toISOString().split('T')[0];

  // Calculate outstanding amounts
  const totalOutstanding = invoices.reduce((sum, inv) =>
    sum + ((inv.total_amount || 0) - (inv.paid_amount || 0)), 0
  );

  // Calculate aging buckets
  const current = invoices.filter(inv => {
    const dueDate = new Date(inv.due_date);
    const daysOverdue = Math.floor((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
    return daysOverdue <= 0 && (inv.total_amount - (inv.paid_amount || 0)) > 0;
  }).reduce((sum, inv) => sum + (inv.total_amount - (inv.paid_amount || 0)), 0);

  const days30 = invoices.filter(inv => {
    const dueDate = new Date(inv.due_date);
    const daysOverdue = Math.floor((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
    return daysOverdue > 0 && daysOverdue <= 30 && (inv.total_amount - (inv.paid_amount || 0)) > 0;
  }).reduce((sum, inv) => sum + (inv.total_amount - (inv.paid_amount || 0)), 0);

  const days60 = invoices.filter(inv => {
    const dueDate = new Date(inv.due_date);
    const daysOverdue = Math.floor((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
    return daysOverdue > 30 && daysOverdue <= 60 && (inv.total_amount - (inv.paid_amount || 0)) > 0;
  }).reduce((sum, inv) => sum + (inv.total_amount - (inv.paid_amount || 0)), 0);

  const days90 = invoices.filter(inv => {
    const dueDate = new Date(inv.due_date);
    const daysOverdue = Math.floor((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
    return daysOverdue > 60 && daysOverdue <= 90 && (inv.total_amount - (inv.paid_amount || 0)) > 0;
  }).reduce((sum, inv) => sum + (inv.total_amount - (inv.paid_amount || 0)), 0);

  const over90 = invoices.filter(inv => {
    const dueDate = new Date(inv.due_date);
    const daysOverdue = Math.floor((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
    return daysOverdue > 90 && (inv.total_amount - (inv.paid_amount || 0)) > 0;
  }).reduce((sum, inv) => sum + (inv.total_amount - (inv.paid_amount || 0)), 0);

    // Create all transactions (invoices, payments, and credit notes) with running balance
  const allTransactions = [
    // Add all invoices as debits
    ...invoices.map(inv => ({
      date: inv.invoice_date,
      type: 'invoice',
      reference: inv.invoice_number,
      description: `Invoice ${inv.invoice_number}`,
      debit: inv.total_amount || 0,
      credit: 0,
      due_date: inv.due_date
    })),
    // Add all payments as credits
    ...payments.map(pay => ({
      date: pay.payment_date,
      type: 'payment',
      reference: pay.payment_number || pay.id || 'PMT',
      description: `Payment - ${pay.method || 'Cash'}`,
      debit: 0,
      credit: pay.amount || 0,
      due_date: null
    })),
    // Add all credit notes as credits
    ...creditNotes.map(cn => ({
      date: cn.credit_note_date,
      type: 'credit_note',
      reference: cn.credit_note_number || cn.id || 'CN',
      description: `Credit Note ${cn.credit_note_number}${cn.reason ? ` (${cn.reason})` : ''}`,
      debit: 0,
      credit: cn.total_amount || 0,
      due_date: null
    }))
  ];

  // Sort by date
  allTransactions.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  // Calculate running balance
  let runningBalance = 0;
  const statementItems = allTransactions.map((transaction, index) => {
    runningBalance += transaction.debit - transaction.credit;

    return {
      description: transaction.description,
      quantity: 1,
      unit_price: Number(transaction.debit || transaction.credit || 0),
      tax_percentage: 0,
      tax_amount: 0,
      tax_inclusive: false,
      line_total: Number(runningBalance),
      balance: Number(runningBalance),
      transaction_date: transaction.date,
      transaction_type: transaction.type,
      reference: transaction.reference,
      debit: Number(transaction.debit || 0),
      credit: Number(transaction.credit || 0),
      due_date: transaction.due_date,
      days_overdue: transaction.due_date ? Math.max(0, Math.floor((today.getTime() - new Date(transaction.due_date).getTime()) / (1000 * 60 * 60 * 24))) : 0
    };
  });

  // Calculate final balance from last transaction
  const finalBalance = statementItems.length > 0 ? statementItems[statementItems.length - 1].line_total : 0;

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-KE', { style: 'currency', currency: resolveCurrency(company?.currency), minimumFractionDigits: 2 }).format(amount);
  };

  const documentData: DocumentData = {
    type: 'statement', // Use statement type for proper formatting
    number: `STMT-${customer.customer_code || customer.id}-${statementDate}`,
    date: statementDate,
    company: company, // Pass company details
    customer: {
      name: customer.name,
      email: customer.email,
      phone: customer.phone,
      address: customer.address,
      city: customer.city,
      country: customer.country,
    },
    items: statementItems,
    subtotal: finalBalance,
    tax_amount: 0,
    total_amount: finalBalance,
    notes: `Statement of Account as of ${new Date(statementDate).toLocaleDateString()}\n\nThis statement shows all transactions including invoices (debits), payments (credits), and credit notes (credits) with running balance.\n\nAging Summary for Outstanding Invoices:\nCurrent: ${formatCurrency(current)}\n1-30 Days: ${formatCurrency(days30)}\n31-60 Days: ${formatCurrency(days60)}\n61-90 Days: ${formatCurrency(days90)}\nOver 90 Days: ${formatCurrency(over90)}`,
    terms_and_conditions: 'Please remit payment for any outstanding amounts. Contact us if you have any questions about this statement.',
  };

  return generatePDF(documentData);
};

// Function for generating remittance advice PDF
export const downloadRemittancePDF = async (remittance: any, company?: CompanyDetails) => {
  // Generate document number using API if not provided
  let remittanceNumber = remittance.adviceNumber || remittance.advice_number;
  if (!remittanceNumber) {
    try {
      remittanceNumber = await generateDocumentNumberAPI('remittance');
    } catch (error) {
      console.error('Failed to generate remittance number:', error);
      remittanceNumber = `REM-${Date.now()}`; // Last resort fallback
    }
  }

  const documentData: DocumentData = {
    type: 'remittance',
    number: remittanceNumber,
    date: remittance.adviceDate || remittance.advice_date || new Date().toISOString().split('T')[0],
    company: company, // Pass company details
    customer: {
      name: remittance.customerName || remittance.customers?.name || 'Unknown Customer',
      email: remittance.customers?.email,
      phone: remittance.customers?.phone,
      address: remittance.customers?.address,
      city: remittance.customers?.city,
      country: remittance.customers?.country,
    },
    items: (remittance.remittance_advice_items || remittance.items || []).map((item: any) => ({
      description: item.document_number
        ? `${item.document_type === 'invoice' ? 'Invoice' : item.document_type === 'credit_note' ? 'Credit Note' : 'Payment'}: ${item.document_number}`
        : item.description
        || `Payment for ${item.invoiceNumber || item.creditNote || 'Document'}`,
      quantity: 1,
      unit_price: item.payment_amount || item.payment || 0,
      tax_percentage: item.tax_percentage || 0,
      tax_amount: item.tax_amount || 0,
      tax_inclusive: item.tax_inclusive || false,
      line_total: item.payment_amount || item.payment || 0,
      // Additional details for remittance-specific display
      document_date: item.document_date || item.date,
      invoice_amount: item.invoice_amount || item.invoiceAmount,
      credit_amount: item.credit_amount || item.creditAmount,
    })),
    subtotal: remittance.totalPayment || remittance.total_payment || 0,
    tax_amount: 0,
    total_amount: remittance.totalPayment || remittance.total_payment || 0,
    notes: remittance.notes || 'Remittance advice for payments made',
    terms_and_conditions: 'This remittance advice details payments made to your account.',
  };

  return generatePDF(documentData);
};

// Function for delivery note PDF generation
export const downloadDeliveryNotePDF = async (deliveryNote: any, company?: CompanyDetails) => {
  // Get invoice information for reference
  const invoiceNumber = deliveryNote.invoice_number ||
                       deliveryNote.invoices?.invoice_number ||
                       (deliveryNote.invoice_id ? `INV-${deliveryNote.invoice_id.slice(-8)}` : 'N/A');

  const documentData: DocumentData = {
    type: 'delivery',
    number: deliveryNote.delivery_note_number || deliveryNote.delivery_number,
    date: deliveryNote.delivery_date,
    delivery_date: deliveryNote.delivery_date,
    delivery_address: deliveryNote.delivery_address,
    delivery_method: deliveryNote.delivery_method,
    carrier: deliveryNote.carrier,
    tracking_number: deliveryNote.tracking_number,
    delivered_by: deliveryNote.delivered_by,
    received_by: deliveryNote.received_by,
    // Add invoice reference for delivery notes
    lpo_number: `Related Invoice: ${invoiceNumber}`,
    company: company, // Pass company details
    customer: {
      name: deliveryNote.customers?.name || 'Unknown Customer',
      email: deliveryNote.customers?.email,
      phone: deliveryNote.customers?.phone,
      address: deliveryNote.customers?.address,
      city: deliveryNote.customers?.city,
      country: deliveryNote.customers?.country,
    },
    items: (deliveryNote.delivery_note_items || deliveryNote.delivery_items)?.map((item: any, index: number) => ({
      description: `${item.products?.name || item.product_name || item.description || 'Unknown Item'}${invoiceNumber !== 'N/A' ? ` (From Invoice: ${invoiceNumber})` : ''}`,
      quantity: item.quantity_delivered || item.quantity || 0,
      unit_price: 0, // Not relevant for delivery notes
      tax_percentage: 0,
      tax_amount: 0,
      tax_inclusive: false,
      line_total: 0,
      unit_of_measure: item.products?.unit_of_measure || item.unit_of_measure || 'pcs',
      // Add delivery-specific details
      quantity_ordered: item.quantity_ordered || item.quantity || 0,
      quantity_delivered: item.quantity_delivered || item.quantity || 0,
    })) || [],
    total_amount: 0, // Not relevant for delivery notes
    notes: deliveryNote.notes || `Items delivered as per Invoice ${invoiceNumber}`,
  };

  return generatePDF(documentData);
};

// Function for LPO PDF generation
export const downloadLPOPDF = async (lpo: any, company?: CompanyDetails) => {
  const documentData: DocumentData = {
    type: 'lpo', // Use LPO document type
    number: lpo.lpo_number,
    date: lpo.lpo_date,
    due_date: lpo.delivery_date,
    delivery_date: lpo.delivery_date,
    delivery_address: lpo.delivery_address,
    company: company, // Pass company details
    customer: {
      name: lpo.suppliers?.name || 'Unknown Supplier',
      email: lpo.suppliers?.email,
      phone: lpo.suppliers?.phone,
      address: lpo.suppliers?.address,
      city: lpo.suppliers?.city,
      country: lpo.suppliers?.country,
    },
    items: lpo.lpo_items?.map((item: any) => {
      const quantity = Number(item.quantity || 0);
      const unitPrice = Number(item.unit_price || 0);
      const taxAmount = Number(item.tax_amount || 0);
      const computedLineTotal = quantity * unitPrice + taxAmount;

      return {
        description: item.description || item.products?.name || 'Unknown Item',
        quantity: quantity,
        unit_price: unitPrice,
        discount_percentage: 0,
        discount_amount: 0,
        tax_percentage: Number(item.tax_rate || 0),
        tax_amount: taxAmount,
        tax_inclusive: false,
        line_total: Number(item.line_total ?? computedLineTotal),
        unit_of_measure: item.products?.unit_of_measure || 'pcs',
      };
    }) || [],
    subtotal: lpo.subtotal,
    tax_amount: lpo.tax_amount,
    total_amount: lpo.total_amount,
    notes: `${lpo.notes || ''}${lpo.contact_person ? `\n\nContact Person: ${lpo.contact_person}` : ''}${lpo.contact_phone ? `\nContact Phone: ${lpo.contact_phone}` : ''}`.trim(),
    terms_and_conditions: lpo.terms_and_conditions,
  };

  return generatePDF(documentData);
};
