export interface KitchenTicketItem {
  name: string;
  categoryId: number;
  categoryName: string;
  variationName?: string | null;
  quantity: number;
  notes?: string | null;
  modifications?: string | null;
  specialRequest?: string | null;
}

export interface ReceiptData {
  businessName: string;
  tableLabel: string;
  datetime: string;
  items: { name: string; variationName?: string | null; quantity: number; price: number }[];
  subtotal: number;
  discountAmount?: number;
  ivaRate: number;
  ivaLabel: string;
  method: string;
  cashTendered?: number | null;
  changeAmount?: number | null;
  receiptFooter?: string;
  receiptNumber?: string;
}

class EscPosBuilder {
  private buf: number[] = [];

  reset(): this { this.buf = []; return this; }

  push(...bytes: number[]): this { this.buf.push(...bytes); return this; }

  str(s: string): this {
    for (let i = 0; i < s.length; i++) {
      this.buf.push(s.charCodeAt(i) & 0xff);
    }
    return this;
  }

  init()    { this.push(0x1B, 0x40); }
  left()    { this.push(0x1B, 0x61, 0x00); }
  center()  { this.push(0x1B, 0x61, 0x01); }
  boldOn()  { this.push(0x1B, 0x45, 0x01); }
  boldOff() { this.push(0x1B, 0x45, 0x00); }
  bigOn()   { this.push(0x1D, 0x21, 0x11); }
  bigOff()  { this.push(0x1D, 0x21, 0x00); }
  cut()          { this.push(0x1D, 0x56, 66, 0); }
  kickDrawer()   { this.push(0x1B, 0x70, 0x00, 0x19, 0xFA); } // ESC p — pulse pin 2
  sep()          { this.str('================================\n'); }

  bigLabel(text: string): void {
    this.sep(); this.center(); this.bigOn();
    this.str(text + '\n');
    this.bigOff(); this.left(); this.sep();
  }

  build(): Uint8Array { return new Uint8Array(this.buf); }

  toBase64(bytes: Uint8Array): string {
    let bin = '';
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin);
  }
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

export function openCashDrawer(): string {
  const b = new EscPosBuilder();
  b.reset(); b.kickDrawer();
  const bytes = b.build();
  return b.toBase64(bytes);
}

export function formatKitchenTicket(
  tableLabel: string,
  orderId: string | number,
  items: KitchenTicketItem[],
  datetime: string,
): Uint8Array {
  const b = new EscPosBuilder();
  b.reset(); b.init();
  b.bigLabel(`${tableLabel}  #${orderId}`);
  b.left(); b.str(`${datetime}\n`); b.sep();

  const grouped = new Map<string, KitchenTicketItem[]>();
  [...items].forEach(item => {
    const key = item.categoryName || 'Other';
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(item);
  });

  for (const [cat, catItems] of grouped) {
    b.boldOn(); b.str(`-- ${cat.toUpperCase()} --\n`); b.boldOff();
    for (const item of catItems) {
      let line = `${item.quantity}x ${item.name}`;
      if (item.variationName) line += ` (${item.variationName})`;
      b.str(line + '\n');
      if (item.notes)          b.str(`  * ${item.notes}\n`);
      if (item.modifications)  b.str(`  > ${item.modifications}\n`);
      if (item.specialRequest) b.str(`  ! ${item.specialRequest}\n`);
    }
    b.str('\n');
  }

  b.bigLabel(`${tableLabel}  #${orderId}`);
  b.str('\n\n\n'); b.cut();
  return b.build();
}

export function formatReceipt(data: ReceiptData): Uint8Array {
  const b = new EscPosBuilder();
  b.reset(); b.init();
  b.bigLabel(data.businessName);
  b.left();
  b.str(`Mesa: ${data.tableLabel}\n`);
  b.str(`${data.datetime}\n`);
  if (data.receiptNumber) b.str(`Nº ${data.receiptNumber}\n`);
  b.sep();

  for (const item of data.items) {
    let name = `${item.quantity}x ${item.name}`;
    if (item.variationName) name += ` (${item.variationName})`;
    const price = `€${(item.price * item.quantity).toFixed(2)}`;
    const pad = Math.max(1, 32 - name.length - price.length);
    b.str(name + ' '.repeat(pad) + price + '\n');
  }

  b.sep();
  const base = data.subtotal / (1 + data.ivaRate / 100);
  const iva  = data.subtotal - base;
  if (data.discountAmount && data.discountAmount > 0) {
    b.str(`${'Descuento'.padEnd(24)}€${data.discountAmount.toFixed(2)}\n`);
  }
  b.str(`${'Subtotal'.padEnd(24)}€${data.subtotal.toFixed(2)}\n`);
  b.str(`${'Base imponible'.padEnd(24)}€${base.toFixed(2)}\n`);
  b.str(`${data.ivaLabel.padEnd(24)}€${iva.toFixed(2)}\n`);
  b.boldOn();
  b.str(`${'TOTAL'.padEnd(24)}€${data.subtotal.toFixed(2)}\n`);
  b.boldOff();
  b.sep();
  b.str(`Método: ${data.method}\n`);
  if (data.cashTendered) b.str(`Entregado: €${data.cashTendered.toFixed(2)}\n`);
  if (data.changeAmount && data.changeAmount > 0) b.str(`Cambio: €${data.changeAmount.toFixed(2)}\n`);
  if (data.receiptFooter) { b.sep(); b.str(data.receiptFooter + '\n'); }
  b.sep(); b.str('\n\n\n'); b.cut();
  return b.build();
}
