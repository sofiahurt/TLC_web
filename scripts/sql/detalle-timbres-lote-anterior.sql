/*
  Reconstruye el detalle (ParamTimbreDeta) del lote anterior de timbres a partir
  de los documentos con UUID: timbrados y cancelados del periodo.

  Uso (SSMS, sobre la base de producción):
    1. Respaldar la base.
    2. Ejecutar con @Confirmar = 0: muestra los resultados y NO guarda nada.
    3. Si los números cuadran, cambiar a @Confirmar = 1 y ejecutar de nuevo.

  No toca los documentos ni los otros lotes. No repite un Tipo + UUID que ya
  esté en el detalle de cualquier lote, así que se puede ejecutar más de una vez.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @Confirmar bit          = 0;                      -- 0 = solo probar
DECLARE @Lote      decimal(7)   = 1;                      -- ID_TIMBRES del lote anterior
DECLARE @Desde     varchar(19)  = '2026-08-20T00:00:00';
DECLARE @Hasta     varchar(19)  = '2026-12-04T09:00:00';  -- inicio del lote actual (excluido)
DECLARE @Proveedor int          = 7625;                   -- timbres usados según el proveedor

-- FechaCancela solo guarda el día, sin hora.
DECLARE @DesdeDia date = LEFT(@Desde, 10);
DECLARE @HastaDia date = LEFT(@Hasta, 10);

IF (SELECT COUNT(*) FROM Empresa2.ParamTimbre WHERE ID_TIMBRES = @Lote) <> 1
BEGIN
  RAISERROR('El lote indicado no existe o está repetido en ParamTimbre.', 16, 1);
  RETURN;
END;
IF EXISTS (SELECT 1 FROM Empresa2.ParamTimbre WHERE ID_TIMBRES = @Lote AND VIGENTE = 1)
BEGIN
  RAISERROR('El lote indicado está VIGENTE; debe ser el lote anterior.', 16, 1);
  RETURN;
END;

IF OBJECT_ID('tempdb..#doc') IS NOT NULL DROP TABLE #doc;
IF OBJECT_ID('tempdb..#mov') IS NOT NULL DROP TABLE #mov;

-- 1) Todos los documentos con UUID
CREATE TABLE #doc (
  Tipo      varchar(20)  COLLATE DATABASE_DEFAULT,
  Serie     varchar(10)  COLLATE DATABASE_DEFAULT NULL,
  Id_FacVen varchar(20)  COLLATE DATABASE_DEFAULT,
  UUID      varchar(255) COLLATE DATABASE_DEFAULT,
  Timbrado  varchar(19)  COLLATE DATABASE_DEFAULT NULL,
  Cancelado bit,
  FechaCan  date NULL
);

INSERT INTO #doc
SELECT 'Factura', LEFT(NULLIF(RTRIM(SerieFac), ''), 10), CONVERT(varchar(20), CONVERT(bigint, Id_NoFactura)),
       LTRIM(RTRIM(UUID)), LEFT(FechaTimbrado, 19),
       CASE WHEN RTRIM(Status) = 'CANCELADA' THEN 1 ELSE 0 END, FechaCancela
  FROM Empresa2.Factura WHERE LTRIM(RTRIM(ISNULL(UUID, ''))) <> '';

INSERT INTO #doc
SELECT 'Pago', NULL, CONVERT(varchar(20), CONVERT(bigint, Id_NoPago)),
       LTRIM(RTRIM(UUID)), LEFT(FechaTimbrado, 19),
       CASE WHEN RTRIM(Status) = 'CANCELADO' THEN 1 ELSE 0 END, NULL
  FROM Empresa2.Pagos WHERE LTRIM(RTRIM(ISNULL(UUID, ''))) <> '';

INSERT INTO #doc
SELECT CASE WHEN RTRIM(Tipo) = 'ND' THEN 'NotaDebito' ELSE 'NotaCredito' END,
       LEFT(NULLIF(RTRIM(Serie), ''), 10), CONVERT(varchar(20), CONVERT(bigint, Id_NotaCredito)),
       LTRIM(RTRIM(UUID)), LEFT(FechaTimbrado, 19),
       CASE WHEN RTRIM(Status) = 'CANCELADO' THEN 1 ELSE 0 END, FechaCancela
  FROM Empresa2.NotaCred WHERE LTRIM(RTRIM(ISNULL(UUID, ''))) <> '';

INSERT INTO #doc
SELECT 'Traslado', LEFT(NULLIF(RTRIM(Serie), ''), 10), LEFT(RTRIM(CartaPorte), 20),
       LTRIM(RTRIM(UUID)), LEFT(FechaTimbrado, 19),
       CASE WHEN RTRIM(Status) IN ('CANCELADO', 'CANCELAD0') THEN 1 ELSE 0 END, FechaCancela
  FROM Empresa2.CartaPorte WHERE LTRIM(RTRIM(ISNULL(UUID, ''))) <> '';

-- 2) Movimientos del periodo que consumieron timbre
SELECT Tipo, Serie, Id_FacVen, UUID, Timbrado AS Orden
  INTO #mov
  FROM #doc
 WHERE Timbrado >= @Desde AND Timbrado < @Hasta;

INSERT INTO #mov (Tipo, Serie, Id_FacVen, UUID, Orden)
SELECT 'Can' + Tipo, Serie, Id_FacVen, UUID,
       ISNULL(CONVERT(varchar(10), FechaCan, 23) + 'T23:59:59', Timbrado)
  FROM #doc
 WHERE Cancelado = 1
   AND (   (FechaCan >= @DesdeDia AND FechaCan <= @HastaDia)
        -- sin fecha de cancelación (Pagos, algunas notas): cuenta si se timbró en el periodo
        OR (FechaCan IS NULL AND Timbrado >= @Desde AND Timbrado < @Hasta));

-- 3) Insertar y cuadrar el lote
BEGIN TRANSACTION;

DECLARE @Antes int = (SELECT COUNT(*) FROM Empresa2.ParamTimbreDeta WHERE Id_Timbres = @Lote);
DECLARE @Base  decimal(7) = (SELECT ISNULL(MAX(Id_NoTimbre), 0)
                               FROM Empresa2.ParamTimbreDeta WITH (UPDLOCK, HOLDLOCK) WHERE Id_Timbres = @Lote);

INSERT INTO Empresa2.ParamTimbreDeta (Id_Timbres, Id_NoTimbre, Tipo, Serie, Id_FacVen, UUID, CodigoError, DesError)
SELECT @Lote, @Base + ROW_NUMBER() OVER (ORDER BY m.Orden, m.Tipo, m.UUID),
       m.Tipo, m.Serie, m.Id_FacVen, m.UUID, '', ''
  FROM #mov m
 WHERE NOT EXISTS (SELECT 1 FROM Empresa2.ParamTimbreDeta d WHERE d.Tipo = m.Tipo AND d.UUID = m.UUID);

DECLARE @Nuevos int = @@ROWCOUNT;
DECLARE @Total  int = (SELECT COUNT(*) FROM Empresa2.ParamTimbreDeta WHERE Id_Timbres = @Lote);

UPDATE Empresa2.ParamTimbre SET TIMBRESUTIL = @Total WHERE ID_TIMBRES = @Lote;

-- 4) Resultados
SELECT Tipo, COUNT(*) AS Registros
  FROM Empresa2.ParamTimbreDeta WHERE Id_Timbres = @Lote
 GROUP BY Tipo ORDER BY Tipo;

SELECT @Antes AS DetalleAntes, @Nuevos AS Insertados, @Total AS TotalDetalle,
       @Proveedor AS SegunProveedor, @Proveedor - @Total AS Diferencia;

SELECT ID_TIMBRES, NOTIMBRES, TIMBRESUTIL, TIMBRESDISP, VIGENTE
  FROM Empresa2.ParamTimbre ORDER BY ID_TIMBRES;

IF @Confirmar = 1
BEGIN
  COMMIT TRANSACTION;
  SELECT 'CAMBIOS GUARDADOS' AS Resultado;
END
ELSE
BEGIN
  ROLLBACK TRANSACTION;
  SELECT 'PRUEBA: no se guardó nada' AS Resultado;
END;
