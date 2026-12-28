# Changelog

## [Unreleased]

### Fixed

- Las fechas de envío que no existen (por ejemplo 31 de septiembre) ya no borran el campo.
- La subida de un respaldo se detiene con un aviso si el servidor no avanza.
- Los datos de empresa mal formados ya no rompen la ficha ni la búsqueda.

### Security

- Actualizadas Next.js (16.3.7 a 16.5.3) y dependencias indirectas con avisos de seguridad; `npm audit` queda en cero vulnerabilidades.

### Added

- Primera versión de AccountAI: gestión de expedientes de clientes para firmas contables, a partir de la base existente.
- "Exportar PDF Ficha" ahora genera un PDF A4 en el servidor con los datos de la empresa y los socios; sin claves por defecto. Quienes pueden ver credenciales pueden marcar "Incluir accesos" (con aviso y registro en auditoría).
