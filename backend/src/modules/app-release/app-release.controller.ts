import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { Public } from '../../common/decorators/public.decorator';
import { AppReleaseService, type AppVersionResponse } from './app-release.service';

export class AppVersionQueryDto {
  @IsOptional()
  @IsString()
  @IsIn(['android', 'ios', 'web'])
  platform?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  channel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  current_version?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version_code?: number;
}

@ApiTags('app-release')
@Controller('app')
export class AppReleaseController {
  constructor(private readonly appRelease: AppReleaseService) {}

  @Public()
  @Get('version')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Consulta si existe una versión más reciente disponible de la app' })
  @ApiQuery({ name: 'platform', required: false, example: 'android' })
  @ApiQuery({ name: 'channel', required: false, example: 'stable' })
  @ApiQuery({ name: 'current_version', required: false, example: '0.1.0' })
  @ApiQuery({ name: 'version_code', required: false, example: 1 })
  getVersion(@Query() query: AppVersionQueryDto): Promise<AppVersionResponse> {
    return this.appRelease.checkVersion({
      platform: query.platform,
      channel: query.channel,
      currentVersion: query.current_version,
      versionCode: query.version_code,
    });
  }
}
