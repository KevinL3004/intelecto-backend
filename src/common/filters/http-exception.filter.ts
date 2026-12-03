import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { QueryFailedError, UpdateValuesMissingError } from 'typeorm';

type HttpBody = string | { error?: string; message?: string | string[] };

/** Formato estándar de error: { statusCode, error, message, timestamp, path } */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Error');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const req = ctx.getRequest();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let error = 'ERROR_INTERNO';
    let message: string | string[] = 'Ocurrió un error inesperado';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse() as HttpBody;
      error = HttpStatus[status] ?? error;
      if (typeof body === 'string') message = body;
      else {
        message = body.message ?? exception.message;
        if (body.error && body.error.toUpperCase() === body.error) error = body.error;
      }
      if (status === HttpStatus.BAD_REQUEST && Array.isArray(message)) error = 'VALIDACION';
      // El mensaje por defecto del throttler es técnico ("ThrottlerException: Too Many Requests").
      if (exception instanceof ThrottlerException)
        message = 'Demasiadas solicitudes, intente más tarde.';
    } else if (exception instanceof QueryFailedError) {
      const code = (exception as QueryFailedError & { code?: string }).code;
      if (code === '23505') {
        status = HttpStatus.CONFLICT;
        error = 'DUPLICADO';
        message = 'Ya existe un registro con esos datos';
      } else if (code === '23503') {
        status = HttpStatus.CONFLICT;
        error = 'EN_USO';
        message = 'El registro está relacionado con otros datos';
      } else if (code === '23514') {
        status = HttpStatus.UNPROCESSABLE_ENTITY;
        error = 'REGLA_BD';
        message = 'Los datos no cumplen una regla del sistema';
      } else if (code === '23502' || code?.startsWith('22')) {
        // 23502: falta un dato obligatorio; 22xxx: dato con formato o rango inválido para la
        // columna. Son errores del cliente: 400 sin revelar detalles de la base (sí al log).
        this.logger.warn(`Dato rechazado por la base (${code}): ${exception.message}`);
        status = HttpStatus.BAD_REQUEST;
        error = 'VALIDACION';
        message = 'Algún dato no tiene un formato o valor válido';
      } else {
        this.logger.error(exception.message);
      }
    } else if (exception instanceof UpdateValuesMissingError) {
      status = HttpStatus.BAD_REQUEST;
      error = 'VALIDACION';
      message = 'No se indicó ningún cambio';
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }

    // Si la respuesta ya salió (p. ej. un archivo), no se puede responder otra vez:
    // intentarlo lanzaría un error fuera de Nest que tumbaría el proceso.
    if (res.headersSent) {
      this.logger.error(`Error después de enviar la respuesta: ${String(message)}`);
      return;
    }
    res.status(status).json({
      statusCode: status,
      error,
      message,
      timestamp: new Date().toISOString(),
      path: req.url,
    });
  }
}
