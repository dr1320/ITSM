import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsObject, IsString, Length, Matches, MaxLength, Min, ValidateNested } from 'class-validator';
import { User } from '../auth/auth.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { IsUuidFormat } from '../common/validation/is-uuid-format';
import type { BusinessCalendar } from './business-calendar';
import { WorkingHoursService } from './working-hours.service';

class HolidayDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'day must be a date like 2027-01-26' })
  day!: string;

  @IsString()
  @Matches(/\S/, { message: 'Every holiday needs a name' })
  @MaxLength(100)
  name!: string;
}

class CalendarDto {
  @IsString()
  @Matches(/\S/, { message: 'Give the working hours a name' })
  @Length(1, 100)
  name!: string;

  @IsString()
  @MaxLength(60)
  timezone!: string;

  /** {"1":[{"start":"09:00","end":"17:00"}]}, 0 = Sunday. An end at or before the start is the next day. */
  @IsObject()
  week!: BusinessCalendar['week'];

  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => HolidayDto)
  holidays!: HolidayDto[];
}

class UpdateCalendarDto extends CalendarDto {
  @IsInt()
  @Min(1)
  version!: number;
}

class PolicyCalendarDto {
  @IsUuidFormat()
  calendarId!: string;
}

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Permissions('admin:settings')
@Controller('admin/working-hours')
export class WorkingHoursController {
  constructor(private readonly hours: WorkingHoursService) {}

  @Get()
  @ApiOperation({ summary: 'Working hours, and which SLA uses which' })
  overview(@CurrentUser() user: User) {
    return this.hours.overview(user);
  }

  @Post()
  create(@Body() body: CalendarDto, @CurrentUser() user: User) {
    return this.hours.create(user, body);
  }

  @Post(':id/preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'Which deadlines a change would move. Changes nothing.' })
  preview(@Param('id', ParseUUIDPipe) id: string, @Body() body: CalendarDto, @CurrentUser() user: User) {
    return this.hours.previewUpdate(user, id, body);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Change working hours and move the deadlines of open tickets' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateCalendarDto, @CurrentUser() user: User) {
    const { version, ...input } = body;
    return this.hours.update(user, id, version, input);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.hours.remove(user, id);
  }

  @Post('policies/:id/preview')
  @HttpCode(200)
  previewPolicy(@Param('id', ParseUUIDPipe) id: string, @Body() body: PolicyCalendarDto, @CurrentUser() user: User) {
    return this.hours.previewPolicy(user, id, body.calendarId);
  }

  @Put('policies/:id')
  @ApiOperation({ summary: 'Choose the working hours of an SLA' })
  setPolicy(@Param('id', ParseUUIDPipe) id: string, @Body() body: PolicyCalendarDto, @CurrentUser() user: User) {
    return this.hours.setPolicyCalendar(user, id, body.calendarId);
  }
}
