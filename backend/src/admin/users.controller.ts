import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { User } from '../auth/auth.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { IsUuidFormat } from '../common/validation/is-uuid-format';
import { UsersService } from './users.service';

class UserDto {
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(254)
  email!: string;

  @IsString()
  @Matches(/\S/, { message: 'Enter a name' })
  @MaxLength(120)
  displayName!: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choose at least one role' })
  @ArrayUnique()
  @IsIn(['end_user', 'tier1_agent', 'tier2_specialist', 'change_manager', 'tenant_admin'], { each: true })
  roles!: string[];

  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUuidFormat({ each: true })
  groupIds!: string[];

  @IsOptional()
  @IsUuidFormat()
  managerId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  department?: string | null;

  @IsString()
  @MaxLength(60)
  timezone!: string;
}

class UpdateUserDto extends UserDto {
  @IsBoolean()
  active!: boolean;

  /** As last read, so that two people cannot overwrite each other. */
  @IsISO8601()
  updatedAt!: string;
}

class GroupDto {
  @IsString()
  @Matches(/\S/, { message: 'Give the group a name' })
  @MaxLength(100)
  name!: string;

  /** 1 = first line. */
  @IsInt()
  @Min(1)
  @Max(5)
  tier!: number;
}

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Permissions('admin:users')
@Controller('admin')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Post('users')
  @ApiOperation({ summary: 'Add an account. Returns a temporary password, once.' })
  create(@Body() body: UserDto, @CurrentUser() user: User) {
    return this.users.create(user, body);
  }

  @Put('users/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateUserDto, @CurrentUser() user: User) {
    return this.users.update(user, id, body);
  }

  @Post('users/:id/reset-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'Replace the password with a temporary one, returned once, and end all sessions' })
  resetPassword(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.users.resetPassword(user, id);
  }

  @Get('groups')
  groups(@CurrentUser() user: User) {
    return this.users.groups(user);
  }

  @Post('groups')
  createGroup(@Body() body: GroupDto, @CurrentUser() user: User) {
    return this.users.createGroup(user, body);
  }

  @Put('groups/:id')
  updateGroup(@Param('id', ParseUUIDPipe) id: string, @Body() body: GroupDto, @CurrentUser() user: User) {
    return this.users.updateGroup(user, id, body);
  }

  @Delete('groups/:id')
  removeGroup(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.users.removeGroup(user, id);
  }
}
