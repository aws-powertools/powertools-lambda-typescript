/**
 * Minimal TypeScript declaration for the avro-js library, which does not have its own type definitions.
 */
declare module 'avro-js' {
  /**
   * A field of an Avro record type.
   */
  interface AvroField {
    /** Get the name of the field as it appears in the schema */
    getName(): string;

    /** Get the type of the field */
    getType(): AvroType;
  }

  /**
   * Interface for the parsed Avro type.
   *
   * `avro-js` implements one class per Avro type and exposes the children of a type
   * through accessors that only exist on the matching class: `getTypes` on unions,
   * `getFields` on records, `getItemsType` on arrays, and `getValuesType` on maps.
   * They are declared as optional members, so the kind of a type can be told from
   * the accessor it carries.
   */
  interface AvroType {
    /**
     * Deserialize an Avro message from a binary buffer
     *
     * @param buffer - Binary buffer containing Avro-encoded data
     * @returns The deserialized object
     */
    fromBuffer(buffer: Buffer): unknown;

    /** Get the type name; with `noRef` set to `true`, return the underlying type name (e.g. `bytes`) instead of a named reference. Unions have neither, so both return `undefined` */
    getName(noRef?: boolean): string | undefined;

    /** Get the types of the branches of a union; only unions have it */
    getTypes?(): AvroType[];

    /** Get the fields of a record; only records have it */
    getFields?(): AvroField[];

    /** Get the type of the items of an array; only arrays have it */
    getItemsType?(): AvroType;

    /** Get the type of the values of a map; only maps have it */
    getValuesType?(): AvroType;
  }

  /**
   * Parse an Avro schema from a JSON string
   *
   * @param schema - Avro schema as a JSON string
   * @returns A parsed Avro type that can be used to serialize and deserialize data
   */
  function parse(schema: string): AvroType;

  // Export the default object with the parse method
  const avro: {
    parse: typeof parse;
  };

  export default avro;
  export type { AvroField, AvroType };
}
