import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { User } from '../auth/auth.service';
import { IsUuidFormat } from '../common/validation/is-uuid-format';
import { OnCallService } from './on-call.service';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const wholeTurns = (o: RotaDto) => !o.shifts?.length;

class ShiftDto {
  @IsString()
  @Matches(/\S/, { message: 'Give every shift a name' })
  @MaxLength(40)
  name!: string;

  /** Weekdays on which it starts, 0 = Sunday. */
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one day for every shift' })
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  days!: number[];

  @Matches(TIME, { message: 'starts must be a time like 06:00' })
  starts!: string;

  /** At or before the start means the next day. */
  @Matches(TIME, { message: 'ends must be a time like 14:00' })
  ends!: string;

  @IsInt()
  @Min(1)
  @Max(28)
  rotateDays!: number;

  @IsArray()
  @ArrayMinSize(1, { message: 'Every shift needs at least one person' })
  @ArrayMaxSize(50)
  @IsUuidFormat({ each: true })
  members!: string[];
}

class RotaDto {
  @IsString()
  @MaxLength(60)
  timezone!: string;

  @ValidateIf(wholeTurns)
  @Matches(TIME, { message: 'handover must be a time like 09:00' })
  handover!: string;

  @ValidateIf(wholeTurns)
  @IsInt()
  @Min(1)
  @Max(28)
  shiftDays!: number;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startsOn must be a date like 2027-01-04' })
  startsOn!: string;

  @ValidateIf(wholeTurns)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsUuidFormat({ each: true })
  members!: string[];

  /** Several shifts a day. Replaces handover, shiftDays and members. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ShiftDto)
  shifts?: ShiftDto[] | null;
}

class PeriodDto {
  @IsISO8601({ strict: true })
  startsAt!: string;

  @IsISO8601({ strict: true })
  endsAt!: string;
}

class TakeOverDto extends PeriodDto {
  @IsUuidFormat()
  userId!: string;
}

class AbsenceDto extends PeriodDto {
  /** Administrators only; otherwise the caller. */
  @IsOptional()
  @IsUuidFormat()
  userId?: string;

  @IsOptional()
  @IsUuidFormat()
  delegateId?: string | null;
}

const period = (b: PeriodDto) => ({ startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt) });

/** All staff can see who is on call and manage their own cover; rotas belong to administrators. */
@ApiTags('on-call')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Permissions('tickets:write')
@Controller('on-call')
export class OnCallController {
  constructor(private readonly onCall: OnCallService) {}

  @Get()
  @ApiOperation({ summary: 'Who is on call now, coming turns, and absences' })
  overview(@CurrentUser() user: User) {
    return this.onCall.overview(user);
  }

  @Put('groups/:id/rota')
  @Permissions('admin:settings')
  setRota(@Param('id', ParseUUIDPipe) id: string, @Body() body: RotaDto, @CurrentUser() user: User) {
    return this.onCall.setRota(user, id, body);
  }

  @Delete('groups/:id/rota')
  @Permissions('admin:settings')
  removeRota(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.onCall.removeRota(user, id);
  }

  @Post('groups/:id/overrides')
  @ApiOperation({ summary: 'Take over a period of the rota' })
  takeOver(@Param('id', ParseUUIDPipe) id: string, @Body() body: TakeOverDto, @CurrentUser() user: User) {
    return this.onCall.takeOver(user, id, { userId: body.userId, ...period(body) });
  }

  @Delete('overrides/:id')
  removeOverride(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.onCall.removeOverride(user, id);
  }

  @Post('absences')
  @ApiOperation({ summary: 'Enter an absence, and who covers' })
  addAbsence(@Body() body: AbsenceDto, @CurrentUser() user: User) {
    return this.onCall.addAbsence(user, { userId: body.userId, delegateId: body.delegateId, ...period(body) });
  }

  @Delete('absences/:id')
  removeAbsence(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.onCall.removeAbsence(user, id);
  }
}
