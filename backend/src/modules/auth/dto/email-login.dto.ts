import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsDefined, IsEmail, IsIn, IsOptional, IsString, Length, Matches, ValidateNested } from 'class-validator';

class ConsentAcceptanceDto {
  @ApiProperty({ example: 'privacy-2026-11-v1' })
  @IsString()
  @Length(1, 40)
  policy_version!: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  accepted!: boolean;
}

export class RegisterEmailDto {
  @ApiProperty({ example: 'usuario@ejemplo.com' })
  @IsEmail({}, { message: 'email debe ser una dirección de correo válida.' })
  email!: string;

  @ApiProperty({ example: 'MiClaveSegura123!' })
  @IsString()
  @Length(6, 100, { message: 'La contraseña debe tener entre 6 y 100 caracteres.' })
  password!: string;

  @ApiProperty({ example: 'José Miguel' })
  @IsString()
  @Length(1, 120)
  display_name!: string;

  @ApiProperty({ example: '018bcfe5-6800-7abc-8def-0123456789ab' })
  @IsString()
  @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, {
    message: 'device_id debe ser un UUID versión 7 válido.',
  })
  device_id!: string;

  @ApiProperty({ enum: ['android', 'ios'], example: 'android' })
  @IsIn(['android', 'ios'], { message: 'platform debe ser android o ios.' })
  platform!: 'android' | 'ios';

  @ApiPropertyOptional({ example: '1.0.0' })
  @IsOptional()
  @IsString()
  @Length(1, 40)
  app_version?: string;

  @ApiProperty({ type: ConsentAcceptanceDto })
  @IsDefined({ message: 'Debes aceptar la política de privacidad para crear una cuenta.' })
  @ValidateNested()
  @Type(() => ConsentAcceptanceDto)
  consent!: ConsentAcceptanceDto;
}

export class LoginEmailDto {
  @ApiProperty({ example: 'usuario@ejemplo.com' })
  @IsEmail({}, { message: 'email debe ser una dirección de correo válida.' })
  email!: string;

  @ApiProperty({ example: 'MiClaveSegura123!' })
  @IsString()
  @Length(6, 100)
  password!: string;

  @ApiProperty({ example: '018bcfe5-6800-7abc-8def-0123456789ab' })
  @IsString()
  @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, {
    message: 'device_id debe ser un UUID versión 7 válido.',
  })
  device_id!: string;

  @ApiProperty({ enum: ['android', 'ios'], example: 'android' })
  @IsIn(['android', 'ios'], { message: 'platform debe ser android o ios.' })
  platform!: 'android' | 'ios';

  @ApiPropertyOptional({ example: '1.0.0' })
  @IsOptional()
  @IsString()
  @Length(1, 40)
  app_version?: string;
}
