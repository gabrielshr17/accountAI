# Changelog

## [Unreleased]

### Fixed

- En el móvil, la cédula y el teléfono de los socios ya no se enciman.
- Las pantallas muestran que están cargando o que no hay datos, y los botones pequeños son más fáciles de tocar.

### Security

- Actualizadas Next.js (16.3.7 a 16.5.3) y dependencias indirectas con avisos de seguridad; `npm audit` queda en cero vulnerabilidades.

### Added

- Primera versión de AccountAI: gestión de expedientes de clientes para firmas contables, a partir de la base existente.
- "Exportar PDF Ficha" ahora genera un PDF A4 en el servidor con los datos de la empresa y los socios; sin claves por defecto. Quienes pueden ver credenciales pueden marcar "Incluir accesos" (con aviso y registro en auditoría).
