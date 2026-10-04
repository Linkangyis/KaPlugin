/** Python SAX parser failures use the conversion-failure CLI status (1). */
export class XmlParseError extends Error {
  constructor(message:string){super(message);this.name='SAXParseException';}
}
