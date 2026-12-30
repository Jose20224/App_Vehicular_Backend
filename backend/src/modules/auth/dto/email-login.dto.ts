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

export class EmailAddressDto {
  @ApiProperty({ example: 'usuario@ejemplo.com' })
  @IsEmail({}, { message: 'email debe ser una dirección de correo válida.' })
  email!: string;
}

export class EmailActionTokenDto {
  @ApiProperty({ description: 'Token de un solo uso recibido por correo.' })
  @IsString()
  @Length(32, 128)
  token!: string;
}

export class PasswordResetConfirmDto extends EmailActionTokenDto {
  @ApiProperty({ example: 'UnaFraseDeAccesoLarga2026!' })
  @IsString()
  @Length(12, 128, { message: 'La nueva contraseña debe tener entre 12 y 128 caracteres.' })
  new_password!: string;
}

export class ChangeEmailPasswordDto {
  @ApiProperty()
  @IsString()
  @Length(1, 128)
  current_password!: string;

  @ApiProperty({ example: 'UnaFraseDeAccesoLarga2026!' })
  @IsString()
  @Length(12, 128, { message: 'La nueva contraseña debe tener entre 12 y 128 caracteres.' })
  new_password!: string;
}

export class RegisterEmailDto {
  @ApiProperty({ example: 'usuario@ejemplo.com' })
  @IsEmail({}, { message: 'email debe ser una dirección de correo válida.' })
  email!: string;

  @ApiProperty({ example: 'UnaFraseDeAccesoLarga2026!' })
  @IsString()
  @Length(12, 128, { message: 'La contraseña debe tener entre 12 y 128 caracteres.' })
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

  @ApiProperty({ enum: ['android', 'ios', 'web'], example: 'android' })
  @IsIn(['android', 'ios', 'web'], { message: 'platform debe ser android, ios o web.' })
  platform!: 'android' | 'ios' | 'web';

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

  @ApiProperty()
  @IsString()
  @Length(1, 128)
  password!: string;

  @ApiProperty({ example: '018bcfe5-6800-7abc-8def-0123456789ab' })
  @IsString()
  @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, {
    message: 'device_id debe ser un UUID versión 7 válido.',
  })
  device_id!: string;

  @ApiProperty({ enum: ['android', 'ios', 'web'], example: 'android' })
  @IsIn(['android', 'ios', 'web'], { message: 'platform debe ser android, ios o web.' })
  platform!: 'android' | 'ios' | 'web';

  @ApiPropertyOptional({ example: '1.0.0' })
  @IsOptional()
  @IsString()
  @Length(1, 40)
  app_version?: string;

  @ApiPropertyOptional({ type: ConsentAcceptanceDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConsentAcceptanceDto)
  consent?: ConsentAcceptanceDto;
}
