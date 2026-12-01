// src/config/constants.js
const DOC_KINDS = [
  "id_front",
  "id_back",
  "selfie",
  "proof_address",
  "criminal_record",
  "certificate",
  "portfolio",
];

// Estados en los que el prestador todavía puede editar su solicitud
const EDITABLE_STATUSES = ["pendiente_documentos", "requiere_correcciones"];

// Documentos que deben estar aprobados para verificar a un prestador
const REQUIRED_DOCS = [
  "id_front",
  "id_back",
  "selfie",
  "proof_address",
  "criminal_record",
];

module.exports = { DOC_KINDS, EDITABLE_STATUSES, REQUIRED_DOCS };
